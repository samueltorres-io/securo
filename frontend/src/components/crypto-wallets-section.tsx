import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { crypto } from '@/lib/api'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import type { CryptoWallet, CryptoWalletBalance } from '@/types'
import { Bitcoin, Plus, Pencil, Trash2, RefreshCw, Copy, Check } from 'lucide-react'
import { usePrivacyMode } from '@/hooks/use-privacy-mode'
import { useAuth } from '@/contexts/auth-context'

function formatCurrency(value: number, currency = 'USD', locale = 'en-US') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value)
}

function formatCrypto(value: number, symbol = 'BTC') {
  return `${value.toFixed(8)} ${symbol}`
}

function truncateAddress(addr: string) {
  if (addr.length <= 16) return addr
  return `${addr.slice(0, 8)}...${addr.slice(-8)}`
}

export function CryptoWalletsSection() {
  const { t, i18n } = useTranslation()
  const locale = i18n.language === 'en' ? 'en-US' : i18n.language
  const { mask } = usePrivacyMode()
  const { user } = useAuth()
  const userCurrency = user?.preferences?.currency_display ?? 'USD'
  const queryClient = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingWallet, setEditingWallet] = useState<CryptoWallet | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // ── Queries ──────────────────────────────────────────────────
  const { data: wallets, isLoading: walletsLoading } = useQuery({
    queryKey: ['crypto', 'wallets'],
    queryFn: crypto.listWallets,
  })

  const { data: portfolio, isLoading: portfolioLoading } = useQuery({
    queryKey: ['crypto', 'portfolio'],
    queryFn: crypto.getPortfolio,
    enabled: (wallets?.length ?? 0) > 0,
    refetchInterval: 5 * 60 * 1000, // refresh every 5 min
  })

  // ── Mutations ────────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (data: { name: string; public_key: string; network?: string }) =>
      crypto.createWallet(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crypto'] })
      setDialogOpen(false)
      toast.success(t('crypto.walletCreated'))
    },
    onError: () => toast.error(t('common.error')),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string }) =>
      crypto.updateWallet(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crypto'] })
      setDialogOpen(false)
      setEditingWallet(null)
      toast.success(t('crypto.walletUpdated'))
    },
    onError: () => toast.error(t('common.error')),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => crypto.deleteWallet(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crypto'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      setDeletingId(null)
      toast.success(t('crypto.walletDeleted'))
    },
    onError: () => toast.error(t('common.error')),
  })

  const refreshMutation = useMutation({
    mutationFn: () => queryClient.invalidateQueries({ queryKey: ['crypto', 'portfolio'] }),
    onSuccess: () => toast.success(t('crypto.refreshed')),
  })

  // ── Helpers ──────────────────────────────────────────────────
  const getWalletBalance = (walletId: string): CryptoWalletBalance | undefined => {
    return portfolio?.wallets.find((w) => w.wallet_id === walletId)
  }

  const handleCopyAddress = (address: string, walletId: string) => {
    navigator.clipboard.writeText(address)
    setCopiedId(walletId)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const totalValue = portfolio
    ? (userCurrency === 'BRL' ? portfolio.total_brl : portfolio.total_usd)
    : 0

  return (
    <>
      <div className="bg-card rounded-xl border border-border shadow-sm">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">{t('crypto.title')}</h2>
            {wallets && wallets.length > 0 && (
              <Badge variant="secondary" className="text-xs font-mono">
                {mask(formatCurrency(totalValue, userCurrency, locale))}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            {wallets && wallets.length > 0 && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => refreshMutation.mutate()}
                title={t('crypto.refresh')}
              >
                <RefreshCw size={14} className={portfolioLoading ? 'animate-spin' : ''} />
              </Button>
            )}
            <Button
              size="sm"
              className="gap-1.5 h-8"
              onClick={() => { setEditingWallet(null); setDialogOpen(true) }}
            >
              <Plus size={14} />
              <span className="hidden sm:inline">{t('crypto.addWallet')}</span>
            </Button>
          </div>
        </div>

        {walletsLoading ? (
          <div className="p-5 space-y-3">
            {Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}
          </div>
        ) : wallets && wallets.length > 0 ? (
          <div className="divide-y divide-border">
            {wallets.map((wallet) => {
              const balance = getWalletBalance(wallet.id)
              const displayValue = balance
                ? (userCurrency === 'BRL' ? balance.balance_brl : balance.balance_usd)
                : null

              return (
                <div
                  key={wallet.id}
                  className="flex items-center gap-3 px-5 py-3.5 hover:bg-muted transition-colors"
                >
                  {/* Icon */}
                  <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-amber-100 text-amber-600 shrink-0">
                    <Bitcoin size={18} />
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-foreground truncate">{wallet.name}</p>
                      <Badge variant="outline" className="text-[10px] shrink-0">{wallet.currency}</Badge>
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <p className="text-xs text-muted-foreground font-mono truncate">
                        {truncateAddress(wallet.public_key)}
                      </p>
                      <button
                        className="p-0.5 text-muted-foreground hover:text-foreground transition-colors shrink-0"
                        onClick={(e) => { e.stopPropagation(); handleCopyAddress(wallet.public_key, wallet.id) }}
                        title={t('common.copy')}
                      >
                        {copiedId === wallet.id ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                      </button>
                    </div>
                  </div>

                  {/* Balance */}
                  <div className="text-right shrink-0">
                    {balance ? (
                      <>
                        <p className="text-sm font-semibold text-foreground tabular-nums">
                          {mask(formatCurrency(displayValue ?? 0, userCurrency, locale))}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {mask(formatCrypto(balance.balance_crypto, balance.crypto_symbol))}
                        </p>
                      </>
                    ) : portfolioLoading ? (
                      <Skeleton className="h-4 w-20" />
                    ) : (
                      <p className="text-xs text-muted-foreground">—</p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <button
                      className="p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/5 transition-colors"
                      onClick={() => { setEditingWallet(wallet); setDialogOpen(true) }}
                      title={t('common.edit')}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      className="p-1.5 rounded-md text-muted-foreground hover:text-rose-500 hover:bg-rose-50 transition-colors"
                      onClick={() => setDeletingId(wallet.id)}
                      title={t('common.delete')}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="px-5 py-8 text-center">
            <Bitcoin size={32} className="mx-auto text-muted-foreground mb-2" />
            <p className="text-sm text-muted-foreground">{t('crypto.noWallets')}</p>
          </div>
        )}
      </div>

      {/* Create/Edit Dialog */}
      <CryptoWalletDialog
        open={dialogOpen}
        onClose={() => { setDialogOpen(false); setEditingWallet(null) }}
        wallet={editingWallet}
        onSave={(data) => {
          if (editingWallet) {
            updateMutation.mutate({ id: editingWallet.id, name: data.name })
          } else {
            createMutation.mutate(data as { name: string; public_key: string; network?: string })
          }
        }}
        loading={createMutation.isPending || updateMutation.isPending}
      />

      {/* Confirm Delete Dialog */}
      <Dialog open={!!deletingId} onOpenChange={() => setDeletingId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('crypto.deleteWallet')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('crypto.confirmDelete')}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingId(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => deletingId && deleteMutation.mutate(deletingId)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? t('common.loading') : t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}


// ── Create/Edit Dialog ──────────────────────────────────────────
function CryptoWalletDialog({
  open,
  onClose,
  wallet,
  onSave,
  loading,
}: {
  open: boolean
  onClose: () => void
  wallet: CryptoWallet | null
  onSave: (data: { name: string; public_key?: string; network?: string }) => void
  loading: boolean
}) {
  const { t } = useTranslation()
  const [name, setName] = useState(wallet?.name ?? '')
  const [publicKey, setPublicKey] = useState(wallet?.public_key ?? '')
  const isEditing = !!wallet

  useEffect(() => {
    setName(wallet?.name ?? '')
    setPublicKey(wallet?.public_key ?? '')
  }, [wallet])

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isEditing ? t('crypto.editWallet') : t('crypto.addWallet')}
          </DialogTitle>
        </DialogHeader>
        <form
          key={wallet?.id ?? 'new-crypto'}
          onSubmit={(e) => {
            e.preventDefault()
            if (isEditing) {
              onSave({ name })
            } else {
              onSave({ name, public_key: publicKey, network: 'bitcoin' })
            }
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label>{t('crypto.walletName')}</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('crypto.walletNamePlaceholder')}
              required
            />
          </div>

          {!isEditing && (
            <>
              <div className="space-y-2">
                <Label>{t('crypto.publicKey')}</Label>
                <Input
                  value={publicKey}
                  onChange={(e) => setPublicKey(e.target.value)}
                  placeholder={t('crypto.publicKeyPlaceholder')}
                  className="font-mono text-xs"
                  required
                />
                <p className="text-xs text-muted-foreground">{t('crypto.publicKeyHint')}</p>
              </div>

              <div className="space-y-2">
                <Label>{t('crypto.network')}</Label>
                <select
                  disabled
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-muted text-foreground"
                >
                  <option value="bitcoin">Bitcoin (BTC)</option>
                </select>
                <p className="text-xs text-muted-foreground">{t('crypto.networkHint')}</p>
              </div>
            </>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? t('common.loading') : t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}