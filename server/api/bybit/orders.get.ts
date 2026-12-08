import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { readValidatedSymbolQuery } from '~/server/utils/orderValidation';
import { DEFAULT_SYMBOL, OrderSide } from '~/utils/constants';

const ACTIVE_ORDER_LIMIT = 50;
const MAX_ORDER_PAGES = 5;
const ACTIVE_ORDER_STATUSES = ['New', 'PartiallyFilled', 'Untriggered'] as const;

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = readValidatedSymbolQuery(query.symbol, DEFAULT_SYMBOL);
    const client = useBybitClient();

    try {
        const allRawOrders: Array<{
            orderId: string
            orderLinkId?: string
            side: string
            price: string
            qty: string
            leavesQty?: string
            orderStatus: string
            takeProfit?: string
            stopLoss?: string
        }> = [];
        let cursor: string | undefined;
        const seenCursors = new Set<string>();

        for (let page = 0; page < MAX_ORDER_PAGES; page++) {
            const response = await client.getActiveOrders({
                category: 'spot',
                symbol,
                openOnly: 0,
                limit: ACTIVE_ORDER_LIMIT,
                cursor,
            });

            if (response.retCode !== 0) {
                console.error(`[Nitro] Bybit error fetching orders (${symbol}): ${response.retCode} - ${response.retMsg}`);
                throw createError({
                    statusCode: 400,
                    statusMessage: response.retMsg,
                });
            }

            const list = response.result?.list ?? [];
            allRawOrders.push(...list);

            const nextCursor = response.result?.nextPageCursor || undefined;
            if (!nextCursor || seenCursors.has(nextCursor) || list.length < ACTIVE_ORDER_LIMIT) {
                break;
            }
            seenCursors.add(nextCursor);
            cursor = nextCursor;
        }

        // Active spot orders include regular open orders and conditional orders waiting for trigger.
        const activeOrders = allRawOrders.filter(o =>
            ACTIVE_ORDER_STATUSES.includes(o.orderStatus as typeof ACTIVE_ORDER_STATUSES[number])
        );

        return activeOrders.map(o => {
            const leaves = Number(o.leavesQty)
            const qty = Number.isFinite(leaves) && leaves > 0 ? leaves : Number(o.qty)
            return {
                id: o.orderId,
                type: o.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
                price: Number(o.price),
                qty,
                status: o.orderStatus,
                orderLinkId: o.orderLinkId || undefined,
                takeProfit: o.takeProfit ? Number(o.takeProfit) : undefined,
                stopLoss: o.stopLoss ? Number(o.stopLoss) : undefined,
            }
        });
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to fetch orders'),
        });
    }
});
