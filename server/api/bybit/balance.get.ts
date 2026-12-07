import { useBybitClient } from '~/server/utils/bybit'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedCoinQuery } from '~/server/utils/orderValidation'
import { computeAvailableCoinBalance, type BybitCoinBalanceLike } from '~/utils/walletBalance'

interface WalletCoinBalance extends BybitCoinBalanceLike {
  coin: string
}

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const coin = readValidatedCoinQuery(query.coin, 'USDT')
  const mode = query.mode === 'available' ? 'available' : 'wallet'
  const client = useBybitClient()

  try {
    let response = await client.getWalletBalance({
      accountType: 'UNIFIED',
      coin,
    })

    // On Unified Trading Accounts, querying a specific coin that has no wallet entry
    // can return retCode 10001; retry UNIFIED without the coin filter first.
    if (response.retCode === 10001 || response.retCode === 10016) {
      response = await client.getWalletBalance({
        accountType: 'UNIFIED',
      })
    }

    // Classic account fallback only if coin-less UNIFIED also fails with 10001/10016
    if (response.retCode === 10001 || response.retCode === 10016) {
      response = await client.getWalletBalance({
        accountType: 'SPOT',
        coin,
      })
    }

    if (response.retCode !== 0) {
      console.error(`[Nitro] Bybit error fetching balance (${coin}): ${response.retCode} - ${response.retMsg}`)
      throw createError({
        statusCode: 400,
        statusMessage: response.retMsg,
      })
    }

    const account = response.result?.list?.[0]
    const coins = account?.coin as WalletCoinBalance[] | undefined
    const asset = coins?.find(c => c.coin.toUpperCase() === coin)

    if (mode === 'available') {
      return computeAvailableCoinBalance(asset, account?.accountType)
    }

    return Number(asset?.walletBalance || 0)
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getErrorMessage(error, 'Failed to fetch balance'),
    })
  }
})
