/* src/components/crypto-portifolio-card.tsx */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { crypto } from '@/lib/api'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts'
import { Bitcoin, TrendingUp, TrendingDown } from 'lucide-react'
import { usePrivacyMode } from '@/hooks/use-privacy-mode'
import { useAuth } from '@/contexts/auth-context'

function formatCurrency(value: number, currency = 'USD', locale = 'en-US') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value)
}

function formatCrypto(value: number, symbol = 'BTC') {
  return `${value.toFixed(8)} ${symbol}`
}

type PriceRange = 7 | 30 | 90

export function CryptoPortfolioCard() {
  const { t, i18n } = useTranslation()
  const locale = i18n.language === 'en' ? 'en-US' : i18n.language
  const { mask, privacyMode, MASK } = usePrivacyMode()
  const { user } = useAuth()
  const userCurrency = user?.preferences?.currency_display ?? 'USD'
  const [priceRange, setPriceRange] = useState<PriceRange>(30)

  // Portfolio data
  const { data: portfolio, isLoading: portfolioLoading } = useQuery({
    queryKey: ['crypto', 'portfolio'],
    queryFn: crypto.getPortfolio,
    refetchInterval: 5 * 60 * 1000,
  })

  // Price history for chart
  const vsCurrency = userCurrency === 'BRL' ? 'brl' : 'usd'
  const { data: priceHistory, isLoading: priceLoading } = useQuery({
    queryKey: ['crypto', 'price-history', priceRange, vsCurrency],
    queryFn: () => crypto.priceHistory('bitcoin', priceRange, vsCurrency),
    enabled: (portfolio?.wallets.length ?? 0) > 0,
  })

  // Don't render if user has no crypto wallets
  if (!portfolioLoading && (!portfolio || portfolio.wallets.length === 0)) {
    return null
  }

  const totalValue = portfolio
    ? (userCurrency === 'BRL' ? portfolio.total_brl : portfolio.total_usd)
    : 0

  const currentPrice = portfolio
    ? (userCurrency === 'BRL' ? portfolio.wallets[0]?.price_brl : portfolio.wallets[0]?.price_usd) ?? 0
    : 0

  // Price change calculation from history
  const priceChange = (() => {
    if (!priceHistory || priceHistory.length < 2) return null
    const first = priceHistory[0].price_usd
    const last = priceHistory[priceHistory.length - 1].price_usd
    const diff = last - first
    const pct = first !== 0 ? (diff / first) * 100 : 0
    return { diff, pct, positive: diff >= 0 }
  })()

  // Chart data
  const chartData = (priceHistory ?? []).map((p) => ({
    date: new Date(p.timestamp).toLocaleDateString(locale, { day: '2-digit', month: 'short' }),
    price: p.price_usd,
  }))

  return (
    <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-amber-100 text-amber-600">
              <Bitcoin size={15} />
            </div>
            <p className="text-sm font-semibold text-foreground">{t('crypto.portfolioTitle')}</p>
          </div>
          {priceChange && (
            <div className={`flex items-center gap-1 text-xs font-medium ${priceChange.positive ? 'text-emerald-600' : 'text-rose-500'}`}>
              {priceChange.positive ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
              <span>{priceChange.positive ? '+' : ''}{priceChange.pct.toFixed(1)}%</span>
              <span className="text-muted-foreground ml-1">({priceRange}d)</span>
            </div>
          )}
        </div>
      </div>

      {/* Summary */}
      <div className="px-5 pt-4 pb-2">
        {portfolioLoading ? (
          <Skeleton className="h-8 w-32" />
        ) : (
          <div>
            <p className="text-2xl font-bold text-foreground tabular-nums">
              {mask(formatCurrency(totalValue, userCurrency, locale))}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              {mask(formatCrypto(portfolio?.total_balance_btc ?? 0, 'BTC'))}
              <span className="mx-1.5">·</span>
              <span>
                1 BTC = {mask(formatCurrency(currentPrice, userCurrency, locale))}
              </span>
            </p>
          </div>
        )}
      </div>

      {/* Price chart */}
      <div className="px-5 pt-2 pb-3">
        <div className="flex items-center gap-1 mb-3">
          {([7, 30, 90] as PriceRange[]).map((days) => (
            <Button
              key={days}
              variant={priceRange === days ? 'default' : 'ghost'}
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setPriceRange(days)}
            >
              {days}d
            </Button>
          ))}
        </div>

        {priceLoading ? (
          <Skeleton className="h-[140px] w-full rounded-lg" />
        ) : chartData.length > 0 ? (
          <div className="h-[140px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="cryptoGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F59E0B" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="#F59E0B" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                  interval="preserveStartEnd"
                  minTickGap={40}
                />
                <YAxis
                  tickFormatter={(v) => {
                    if (privacyMode) return ''
                    if (v >= 1000) return `${(v / 1000).toFixed(0)}k`
                    return v.toFixed(0)
                  }}
                  tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                  axisLine={false}
                  tickLine={false}
                  width={44}
                  domain={['auto', 'auto']}
                />
                <Tooltip
                  formatter={(value) => [
                    privacyMode ? MASK : formatCurrency(Number(value), userCurrency, locale),
                    'BTC',
                  ]}
                  contentStyle={{
                    background: 'var(--card)',
                    color: 'var(--foreground)',
                    border: '1px solid var(--border)',
                    borderRadius: '0.75rem',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="price"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  fill="url(#cryptoGrad)"
                  dot={false}
                  activeDot={{ r: 3, fill: '#F59E0B' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : null}
      </div>

      {/* Per-wallet breakdown */}
      {portfolio && portfolio.wallets.length > 1 && (
        <div className="border-t border-border divide-y divide-border">
          {portfolio.wallets.map((w) => {
            const value = userCurrency === 'BRL' ? w.balance_brl : w.balance_usd
            return (
              <div key={w.wallet_id} className="flex items-center gap-3 px-5 py-2.5">
                <div className="flex items-center justify-center w-6 h-6 rounded bg-amber-100 text-amber-600 shrink-0">
                  <Bitcoin size={12} />
                </div>
                <span className="text-sm text-foreground flex-1 truncate">{w.wallet_name || w.address.slice(0, 12)}</span>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold tabular-nums">{mask(formatCurrency(value, userCurrency, locale))}</p>
                  <p className="text-[10px] text-muted-foreground tabular-nums">{mask(formatCrypto(w.balance_crypto, w.crypto_symbol))}</p>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}