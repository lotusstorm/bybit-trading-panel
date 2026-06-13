const DEFAULT_DECIMALS = 2
const SMALL_PRICE_DECIMALS = 4
const TINY_PRICE_DECIMALS = 8
const LARGE_QTY_DECIMALS = 2
const DEFAULT_QTY_DECIMALS = 4
const TINY_QTY_DECIMALS = 6

export const compactNumberFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: DEFAULT_DECIMALS,
  minimumFractionDigits: 0,
})

export const getStepDecimals = (step?: string, fallback = DEFAULT_DECIMALS) => {
  const normalized = step?.trim()
  if (!normalized) return fallback

  if (normalized.toLowerCase().includes('e-')) {
    const exponent = Number(normalized.toLowerCase().split('e-')[1])
    return Number.isFinite(exponent) ? exponent : fallback
  }

  const [, decimalPart = ''] = normalized.split('.')
  return decimalPart.replace(/0+$/, '').length
}

export const trimFixed = (value: number, decimals: number) => {
  if (!Number.isFinite(value)) return '0'

  return value
    .toFixed(decimals)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')
}

export const adaptivePriceDecimals = (value: number, tickSize?: string) => {
  const tickDecimals = getStepDecimals(tickSize, value >= 1 ? DEFAULT_DECIMALS : SMALL_PRICE_DECIMALS)

  if (value >= 100) return DEFAULT_DECIMALS
  if (value >= 1) return Math.min(SMALL_PRICE_DECIMALS, Math.max(DEFAULT_DECIMALS, tickDecimals))
  return Math.min(TINY_PRICE_DECIMALS, Math.max(SMALL_PRICE_DECIMALS, tickDecimals))
}

export const adaptiveQtyDecimals = (value: number, qtyStep?: string) => {
  const stepDecimals = getStepDecimals(qtyStep, value >= 1 ? DEFAULT_QTY_DECIMALS : TINY_QTY_DECIMALS)

  if (value >= 100) return Math.min(LARGE_QTY_DECIMALS, stepDecimals)
  if (value >= 1) return Math.min(DEFAULT_QTY_DECIMALS, Math.max(0, stepDecimals))
  return Math.min(TINY_QTY_DECIMALS, Math.max(DEFAULT_DECIMALS, stepDecimals))
}

export const formatAdaptivePrice = (value: number, tickSize?: string) => {
  return value > 0 ? trimFixed(value, adaptivePriceDecimals(value, tickSize)) : '0'
}

export const formatAdaptiveQty = (value: number, qtyStep?: string) => {
  return value > 0 ? trimFixed(value, adaptiveQtyDecimals(value, qtyStep)) : '0'
}

export const formatSignedCurrency = (value: number) => {
  return `${value >= 0 ? '+' : ''}${compactNumberFormatter.format(value)}`
}

export const formatSignedPercent = (value: number, decimals = 1) => {
  return `${value >= 0 ? '+' : ''}${value.toFixed(decimals)}%`
}
