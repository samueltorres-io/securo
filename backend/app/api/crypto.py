# app/api/crypto.py

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import current_active_user
from app.core.database import get_async_session
from app.models.user import User
from app.schemas.crypto_wallet import (
    CryptoWalletCreate,
    CryptoWalletUpdate,
    CryptoWalletRead,
    CryptoWalletBalance,
    CryptoPortfolio,
    CryptoPricePoint,
)
from app.services import crypto_service

router = APIRouter(prefix="/api/crypto", tags=["crypto"])

@router.get("/wallets", response_model=list[CryptoWalletRead])
async def list_wallets(
    session: AsyncSession = Depends(get_async_session),
    user: User = Depends(current_active_user),
):
    wallets = await crypto_service.get_crypto_wallets(session, user.id)
    return [
        {
            "id": w.id,
            "user_id": w.user_id,
            "name": w.name,
            "type": w.type,
            "public_key": w.public_key,
            "network": w.network or "bitcoin",
            "currency": w.currency,
            "is_closed": w.is_closed,
            "closed_at": w.closed_at,
        }
        for w in wallets
    ]

@router.post("/wallets", response_model=CryptoWalletRead, status_code=status.HTTP_201_CREATED)
async def create_wallet(
    data: CryptoWalletCreate,
    session: AsyncSession = Depends(get_async_session),
    user: User = Depends(current_active_user),
):
    try:
        wallet = await crypto_service.create_crypto_wallet(
            session, user.id, data.name, data.public_key, data.network,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return {
        "id": wallet.id,
        "user_id": wallet.user_id,
        "name": wallet.name,
        "type": wallet.type,
        "public_key": wallet.public_key,
        "network": wallet.network or "bitcoin",
        "currency": wallet.currency,
        "is_closed": wallet.is_closed,
        "closed_at": wallet.closed_at,
    }

@router.patch("/wallets/{wallet_id}", response_model=CryptoWalletRead)
async def update_wallet(
    wallet_id: uuid.UUID,
    data: CryptoWalletUpdate,
    session: AsyncSession = Depends(get_async_session),
    user: User = Depends(current_active_user),
):
    wallet = await crypto_service.update_crypto_wallet(
        session, wallet_id, user.id, name=data.name,
    )
    if not wallet:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found")
    return {
        "id": wallet.id,
        "user_id": wallet.user_id,
        "name": wallet.name,
        "type": wallet.type,
        "public_key": wallet.public_key,
        "network": wallet.network or "bitcoin",
        "currency": wallet.currency,
        "is_closed": wallet.is_closed,
        "closed_at": wallet.closed_at,
    }

@router.delete("/wallets/{wallet_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_wallet(
    wallet_id: uuid.UUID,
    session: AsyncSession = Depends(get_async_session),
    user: User = Depends(current_active_user),
):
    deleted = await crypto_service.delete_crypto_wallet(session, wallet_id, user.id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found")

@router.get("/wallets/{wallet_id}/balance", response_model=CryptoWalletBalance)
async def get_wallet_balance(
    wallet_id: uuid.UUID,
    session: AsyncSession = Depends(get_async_session),
    user: User = Depends(current_active_user),
):
    from sqlalchemy import select as sa_select
    from app.models.account import Account

    result = await session.execute(
        sa_select(Account).where(
            Account.id == wallet_id,
            Account.user_id == user.id,
            Account.type == "crypto",
        )
    )
    wallet = result.scalar_one_or_none()
    if not wallet:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found")

    network = wallet.network or "bitcoin"
    try:
        balance = await crypto_service.get_wallet_balance(wallet.public_key, network)
        prices = await crypto_service.get_crypto_price(network)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch blockchain data: {str(e)}",
        )

    bal_float = float(balance)
    from datetime import datetime, timezone
    return {
        "wallet_id": wallet.id,
        "address": wallet.public_key,
        "network": network,
        "balance_crypto": bal_float,
        "crypto_symbol": wallet.currency,
        "price_usd": prices["usd"],
        "price_brl": prices["brl"],
        "balance_usd": round(bal_float * prices["usd"], 2),
        "balance_brl": round(bal_float * prices["brl"], 2),
        "last_updated": datetime.now(timezone.utc),
    }

@router.get("/portfolio", response_model=CryptoPortfolio)
async def get_portfolio(
    session: AsyncSession = Depends(get_async_session),
    user: User = Depends(current_active_user),
):
    try:
        portfolio = await crypto_service.get_portfolio(session, user.id)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch portfolio: {str(e)}",
        )
    return portfolio

@router.get("/price-history", response_model=list[CryptoPricePoint])
async def get_price_history(
    network: str = Query("bitcoin"),
    days: int = Query(30, ge=1, le=365),
    vs_currency: str = Query("usd"),
    user: User = Depends(current_active_user),
):
    try:
        history = await crypto_service.get_price_history(network, days, vs_currency)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to fetch price history: {str(e)}",
        )
    return [
        {"timestamp": p["timestamp"], "price_usd": p["price"], "price_brl": None}
        for p in history
    ]