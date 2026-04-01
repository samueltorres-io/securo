# app/schemas/crypto_wallet.py

import uuid
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


# Create / Update
class CryptoWalletCreate(BaseModel):
    """Create a crypto wallet account.
    No balance or balance_date — the balance comes from the blockchain.
    """
    name: str = Field(..., min_length=1, max_length=255)
    public_key: str = Field(..., min_length=1, max_length=255)
    network: str = "bitcoin"  # future-proof: "bitcoin", "ethereum", …


class CryptoWalletUpdate(BaseModel):
    name: Optional[str] = None


# Read
class CryptoWalletRead(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    name: str
    type: str  # always "crypto"
    public_key: Optional[str] = None
    network: str
    currency: str  # "BTC", "ETH", …
    is_closed: bool = False
    closed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


# Live balance (returned by /crypto/wallets/{id}/balance)
class CryptoWalletBalance(BaseModel):
    wallet_id: uuid.UUID
    address: str
    network: str
    balance_crypto: float          # e.g. 0.05 BTC
    crypto_symbol: str             # "BTC"
    price_usd: float               # current price in USD
    price_brl: float               # current price in BRL
    balance_usd: float             # balance × price_usd
    balance_brl: float             # balance × price_brl
    last_updated: datetime


# Portfolio (aggregated across all wallets)
class CryptoPortfolio(BaseModel):
    total_balance_btc: float = 0.0
    total_usd: float = 0.0
    total_brl: float = 0.0
    wallets: list[CryptoWalletBalance] = []
    last_updated: datetime


# Price history point (for charts)
class CryptoPricePoint(BaseModel):
    timestamp: datetime
    price_usd: float
    price_brl: Optional[float] = None