<template>
  <div class="mt-4 mb-2 overflow-hidden">
    <table class="w-full text-xs text-left">
      <thead>
        <tr class="text-text-dim cursor-help">
          <th class="font-normal pb-2 text-left" title="Направление ордера: покупка или продажа">type</th>
          <th
class="font-normal pb-2 text-right pr-[1.2rem]"
            title="Количество исполненных сделок и суммарный объем монеты">count</th>
          <th class="font-normal pb-2 text-right truncate pr-[1.5rem]" title="Средневзвешенная цена в USD">
            ~buy/sell (USD)</th>
          <th class="font-normal pb-2 text-right pr-[0.8rem]" title="Сколько USD потрачено на покупки или получено от продаж">
            amount (USD)</th>
          <th
class="font-normal pb-2 text-right"
            title="Нереализованный PnL для покупок и реализованный PnL для продаж">profit (USD)</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in stats" :key="row.type" class="">
          <td class="py-1 text-left capitalize">{{ row.type.toLowerCase() }}</td>
          <td class="py-1 text-right font-sans pr-[1.2rem]">
            {{ row.count }}
            <span class="text-text-dim">
              ({{ row.coins.toFixed(3) }})
            </span>
          </td>
          <td class="py-1 text-right font-sans pr-[1.5rem]">
            {{ row.avgPrice.toFixed(2) }}
            <span v-if="row.type === OrderSide.SELL" class="text-text-dim">
              ({{ avgPriceDiffPercent.toFixed(2) }}%)
            </span>
          </td>
          <td
class="py-1 text-right font-sans pr-[0.8rem]"
            :class="row.type === OrderSide.BUY ? 'text-text-primary' : 'text-text-primary'">
            {{ row.amount.toFixed(2) }}
          </td>
          <td
class="py-1 text-right font-sans pr-[0.8rem]"
            :class="row.type === OrderSide.BUY ? 'text-text-primary' : 'text-text-primary'">
            {{ row.type === OrderSide.BUY ? totalProfit.toFixed(2) : potentialProfit.toFixed(2) }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { OrderSide } from '~/utils/constants';

const props = defineProps<{
  stats: Array<{
    type: OrderSide,
    count: number,
    coins: number,
    avgPrice: number,
    amount: number,
  }>
  potentialProfit: number,
  totalProfit: number,
  avgBuyPrice: number,
  avgSellPrice: number,
}>()

const avgPriceDiffPercent = computed(() => {
  return ((props.avgSellPrice - props.avgBuyPrice) / props.avgSellPrice) * 100 || 0
})
</script>
