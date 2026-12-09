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

const fixedNumberFormatters = new Map<number, Intl.NumberFormat>()

export const formatFixedNumber = (value: number, decimals: number) => {
  if (!Number.isFinite(value)) return '0'
  const clamped = Math.max(0, Math.min(10, Math.floor(decimals)))
  let formatter = fixedNumberFormatters.get(clamped)
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: clamped,
      maximumFractionDigits: clamped,
    })
    fixedNumberFormatters.set(clamped, formatter)
  }
  return formatter.format(value)
}

const shortDateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

export const formatShortDateTime = (timestamp: number) => {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  return shortDateTimeFormatter.format(timestamp)
}

export const getStepDecimals = (step?: string, fallback = DEFAULT_DECIMALS) => {
  const normalized = step?.trim().toLowerCase()
  if (!normalized) return fallback

  const expMatch = normalized.match(/^(\d+(?:\.(\d+))?)e([+-]?\d+)$/)
  if (expMatch) {
    const fracLen = expMatch[2]?.replace(/0+$/, '').length ?? 0
    const exp = Number(expMatch[3])
    return Number.isFinite(exp) ? Math.max(0, fracLen - exp) : fallback
  }

  const [, decimalPart = ''] = normalized.split('.')
  return decimalPart.replace(/0+$/, '').length
}

export const floorQtyToStep = (value: number, step?: string): number => {
  if (!Number.isFinite(value) || value <= 0) return 0
  const parsedStep = step ? Number(step) : 0
  if (!Number.isFinite(parsedStep) || parsedStep <= 0) return value
  const quotient = value / parsedStep
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(quotient)) * 8
  const units = Math.floor(quotient + epsilon)
  if (units <= 0) return 0
  const decimals = Math.min(10, getStepDecimals(step, 8))
  return Number((units * parsedStep).toFixed(decimals))
}

export const trimFixed = (value: number, decimals: number) => {
  if (!Number.isFinite(value)) return '0'

  const trimmed = value
    .toFixed(Math.min(18, Math.max(0, Math.floor(decimals))))
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')
  return trimmed === '-0' ? '0' : trimmed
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
  if (!Number.isFinite(value)) return '+0'
  const normalized = Math.abs(value) < 0.005 ? 0 : value
  return `${normalized >= 0 ? '+' : ''}${compactNumberFormatter.format(normalized)}`
}

export const formatSignedPercent = (value: number, decimals = 1) => {
  const clamped = Math.min(8, Math.max(0, Math.floor(decimals)))
  if (!Number.isFinite(value)) return `+${(0).toFixed(clamped)}%`
  const threshold = 0.5 * (10 ** -clamped)
  const normalized = Math.abs(value) < threshold ? 0 : value
  return `${normalized >= 0 ? '+' : ''}${normalized.toFixed(clamped)}%`
}
