# app/services/crypto_service.py

"""
Cryptocurrency wallet service.

- Bitcoin balance: Blockstream API (free, no key)
- Prices: CoinGecko (primary, optional API key) → Binance (fallback)
- Simple in-memory TTL cache for prices to respect rate limits.
"""

import os
import time
import uuid
import logging
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account

logger = logging.getLogger(__name__)

COINGECKO_API_KEY: str = os.getenv("COINGECKO_API_KEY", "")
PRICE_CACHE_TTL: int = int(os.getenv("CRYPTO_PRICE_CACHE_TTL", "300"))

NETWORK_CONFIG = {
    "bitcoin": {
        "currency": "BTC",
        "coingecko_id": "bitcoin",
        "binance_symbol": "BTCUSDT",
        "decimals": 8,  # satoshis
    },
    # Ready for future networks:
    # "ethereum": {
    #     "currency": "ETH",
    #     "coingecko_id": "ethereum",
    #     "binance_symbol": "ETHUSDT",
    #     "decimals": 18,
    # },
}

# In-memory price cache
_price_cache: dict[str, dict] = {}

def _cache_key(coin_id: str, vs: str) -> str:
    return f"{coin_id}:{vs}"

def _get_cached_price(coin_id: str, vs: str) -> Optional[float]:
    key = _cache_key(coin_id, vs)
    entry = _price_cache.get(key)
    if entry and (time.time() - entry["ts"]) < PRICE_CACHE_TTL:
        return entry["price"]
    return None

def _set_cached_price(coin_id: str, vs: str, price: float) -> None:
    _price_cache[_cache_key(coin_id, vs)] = {"price": price, "ts": time.time()}

# Blockchain balance
async def get_btc_balance(address: str) -> Decimal:
    """Fetch confirmed BTC balance from Blockstream API."""
    url = f"https://blockstream.info/api/address/{address}"
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        data = resp.json()

    stats = data.get("chain_stats", {})
    funded = stats.get("funded_txo_sum", 0)
    spent = stats.get("spent_txo_sum", 0)
    satoshis = funded - spent
    return Decimal(satoshis) / Decimal("100_000_000")

async def get_wallet_balance(address: str, network: str = "bitcoin") -> Decimal:
    """Dispatch to the correct blockchain fetcher."""
    if network == "bitcoin":
        return await get_btc_balance(address)
    raise ValueError(f"Unsupported network: {network}")

# Price fetching
async def _fetch_coingecko_price(coin_id: str, vs_currencies: str = "usd,brl") -> dict[str, float]:
    """Primary: CoinGecko simple/price endpoint."""
    base = "https://api.coingecko.com/api/v3"
    if COINGECKO_API_KEY:
        base = "https://pro-api.coingecko.com/api/v3"

    params = {"ids": coin_id, "vs_currencies": vs_currencies}
    headers = {}
    if COINGECKO_API_KEY:
        headers["x-cg-pro-api-key"] = COINGECKO_API_KEY

    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get(f"{base}/simple/price", params=params, headers=headers)
        resp.raise_for_status()
        data = resp.json()

    # data = {"bitcoin": {"usd": 67000, "brl": 340000}}
    return data.get(coin_id, {})


async def _fetch_binance_price(symbol: str) -> float:
    """Fallback: Binance ticker price (USD only)."""
    url = f"https://api.binance.com/api/v3/ticker/price?symbol={symbol}"
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        data = resp.json()
    return float(data["price"])


async def get_crypto_price(network: str = "bitcoin") -> dict[str, float]:
    """
    Return {"usd": ..., "brl": ...} for the given network.
    Uses cache → CoinGecko → Binance fallback.
    """
    cfg = NETWORK_CONFIG.get(network)
    if not cfg:
        raise ValueError(f"Unsupported network: {network}")

    coin_id = cfg["coingecko_id"]

    # Check cache
    cached_usd = _get_cached_price(coin_id, "usd")
    cached_brl = _get_cached_price(coin_id, "brl")
    if cached_usd is not None and cached_brl is not None:
        return {"usd": cached_usd, "brl": cached_brl}

    # Try CoinGecko
    try:
        prices = await _fetch_coingecko_price(coin_id, "usd,brl")
        usd = prices.get("usd", 0.0)
        brl = prices.get("brl", 0.0)
        _set_cached_price(coin_id, "usd", usd)
        _set_cached_price(coin_id, "brl", brl)
        return {"usd": usd, "brl": brl}
    except Exception as e:
        logger.warning("CoinGecko failed, falling back to Binance: %s", e)

    # Fallback: Binance (USD only, estimate BRL with a rough rate)
    try:
        usd = await _fetch_binance_price(cfg["binance_symbol"])
        _set_cached_price(coin_id, "usd", usd)

        # Try to get BRL rate from Binance too
        try:
            brl_rate = await _fetch_binance_price("USDTBRL")
            brl = usd * brl_rate
        except Exception:
            brl = 0.0  # Can't determine BRL from Binance alone

        _set_cached_price(coin_id, "brl", brl)
        return {"usd": usd, "brl": brl}
    except Exception as e:
        logger.error("Binance also failed: %s", e)
        raise RuntimeError("Could not fetch crypto price from any provider")


# Price history (for charts)
async def get_price_history(
    network: str = "bitcoin",
    days: int = 30,
    vs_currency: str = "usd",
) -> list[dict]:
    """
    Fetch historical prices from CoinGecko /market_chart endpoint.
    Returns [{"timestamp": ..., "price": ...}, ...].
    """
    cfg = NETWORK_CONFIG.get(network)
    if not cfg:
        raise ValueError(f"Unsupported network: {network}")

    base = "https://api.coingecko.com/api/v3"
    if COINGECKO_API_KEY:
        base = "https://pro-api.coingecko.com/api/v3"

    params = {"vs_currency": vs_currency, "days": str(days)}
    headers = {}
    if COINGECKO_API_KEY:
        headers["x-cg-pro-api-key"] = COINGECKO_API_KEY

    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.get(
            f"{base}/coins/{cfg['coingecko_id']}/market_chart",
            params=params,
            headers=headers,
        )
        resp.raise_for_status()
        data = resp.json()

    points = []
    for ts_ms, price in data.get("prices", []):
        points.append({
            "timestamp": datetime.fromtimestamp(ts_ms / 1000, tz=timezone.utc).isoformat(),
            "price": round(price, 2),
        })
    return points


# Wallet CRUD helpers
async def get_crypto_wallets(session: AsyncSession, user_id: uuid.UUID) -> list[Account]:
    """Get all crypto-type accounts for a user."""
    result = await session.execute(
        select(Account).where(
            Account.user_id == user_id,
            Account.type == "crypto",
            Account.is_closed == False,
        ).order_by(Account.name)
    )
    return list(result.scalars().all())


async def create_crypto_wallet(
    session: AsyncSession,
    user_id: uuid.UUID,
    name: str,
    public_key: str,
    network: str = "bitcoin",
) -> Account:
    """Create an Account of type 'crypto' with no opening balance."""
    cfg = NETWORK_CONFIG.get(network)
    if not cfg:
        raise ValueError(f"Unsupported network: {network}")

    account = Account(
        user_id=user_id,
        name=name,
        type="crypto",
        balance=Decimal("0.00"),  # not used for crypto, balance is live
        currency=cfg["currency"],
        public_key=public_key,
        network=network,
    )
    session.add(account)
    await session.commit()
    await session.refresh(account)
    return account


async def delete_crypto_wallet(
    session: AsyncSession, wallet_id: uuid.UUID, user_id: uuid.UUID
) -> bool:
    """Delete a crypto wallet account."""
    result = await session.execute(
        select(Account).where(
            Account.id == wallet_id,
            Account.user_id == user_id,
            Account.type == "crypto",
        )
    )
    account = result.scalar_one_or_none()
    if not account:
        return False

    await session.delete(account)
    await session.commit()
    return True


async def update_crypto_wallet(
    session: AsyncSession, wallet_id: uuid.UUID, user_id: uuid.UUID,
    name: Optional[str] = None,
) -> Optional[Account]:
    """Update crypto wallet name."""
    result = await session.execute(
        select(Account).where(
            Account.id == wallet_id,
            Account.user_id == user_id,
            Account.type == "crypto",
        )
    )
    account = result.scalar_one_or_none()
    if not account:
        return None

    if name is not None:
        account.name = name

    await session.commit()
    await session.refresh(account)
    return account


# Portfolio (aggregated)
async def get_portfolio(session: AsyncSession, user_id: uuid.UUID) -> dict:
    """
    Fetch live balances for all crypto wallets and aggregate.
    Returns a portfolio dict with totals and per-wallet breakdown.
    """
    wallets = await get_crypto_wallets(session, user_id)
    if not wallets:
        return {
            "total_balance_btc": 0.0,
            "total_usd": 0.0,
            "total_brl": 0.0,
            "wallets": [],
            "last_updated": datetime.now(timezone.utc).isoformat(),
        }

    # Get prices once for all wallets (they're all BTC for now)
    prices = await get_crypto_price("bitcoin")
    now = datetime.now(timezone.utc)

    wallet_balances = []
    total_btc = Decimal("0")

    for w in wallets:
        try:
            balance = await get_wallet_balance(w.public_key, w.network or "bitcoin")
        except Exception as e:
            logger.warning("Failed to fetch balance for wallet %s: %s", w.id, e)
            balance = Decimal("0")

        total_btc += balance
        bal_float = float(balance)

        wallet_balances.append({
            "wallet_id": str(w.id),
            "wallet_name": w.name,
            "address": w.public_key,
            "network": w.network or "bitcoin",
            "balance_crypto": bal_float,
            "crypto_symbol": w.currency,
            "price_usd": prices["usd"],
            "price_brl": prices["brl"],
            "balance_usd": round(bal_float * prices["usd"], 2),
            "balance_brl": round(bal_float * prices["brl"], 2),
            "last_updated": now.isoformat(),
        })

    total_btc_float = float(total_btc)
    return {
        "total_balance_btc": total_btc_float,
        "total_usd": round(total_btc_float * prices["usd"], 2),
        "total_brl": round(total_btc_float * prices["brl"], 2),
        "wallets": wallet_balances,
        "last_updated": now.isoformat(),
    }