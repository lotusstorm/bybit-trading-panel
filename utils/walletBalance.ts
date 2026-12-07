export interface BybitCoinBalanceLike {
  walletBalance?: string | number
  locked?: string | number
  free?: string | number
  totalOrderIM?: string | number
  totalPositionIM?: string | number
  bonus?: string | number
}

const toNonNegativeNumber = (value: string | number | undefined): number => {
  if (value === undefined || value === '') return 0
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/**
 * Computes free available spot balance for a Bybit coin entry (UNIFIED or classic SPOT).
 * On Unified Trading Accounts, `free` / `availableToWithdraw` are deprecated (empty or "0"),
 * so free funds equal walletBalance minus locked (open spot orders) and margin IM/bonus.
 */
export const computeAvailableCoinBalance = (
  coin?: BybitCoinBalanceLike | null,
  accountType?: string
): number => {
  if (!coin) return 0

  const isClassicSpot = accountType?.toUpperCase() === 'SPOT'
  if (coin.free !== undefined && coin.free !== '') {
    const parsedFree = Number(coin.free)
    if (Number.isFinite(parsedFree) && (isClassicSpot ? parsedFree >= 0 : parsedFree > 0)) {
      return Number(parsedFree.toFixed(8))
    }
  }

  const wallet = toNonNegativeNumber(coin.walletBalance)
  const locked = toNonNegativeNumber(coin.locked)
  const orderIm = toNonNegativeNumber(coin.totalOrderIM)
  const positionIm = toNonNegativeNumber(coin.totalPositionIM)
  const bonus = toNonNegativeNumber(coin.bonus)

  return Number(Math.max(0, wallet - locked - orderIm - positionIm - bonus).toFixed(8))
}
