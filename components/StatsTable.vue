<template>
  <div class="mt-4 mb-2 overflow-hidden">
    <table class="w-full text-xs text-left">
      <thead>
        <tr class="text-text-secondary">
          <th class="font-normal pb-2 text-left">type</th>
          <th class="font-normal pb-2 text-right pr-[1.2rem]">count</th>
          <th class="font-normal pb-2 text-right truncate pr-[1.5rem]">~buy/sell (USD)</th>
          <th class="font-normal pb-2 text-right pr-[0.8rem]">amount (USD)</th>
          <th class="font-normal pb-2 text-right">profit (USD)</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in stats" :key="row.type" class="">
          <td class="py-1 text-left capitalize">{{ row.type.toLowerCase() }}</td>
          <td class="py-1 text-right font-sans pr-[1.2rem]">{{ row.count }} <span class="text-text-secondary">({{ row.coins }})</span></td>
          <td class="py-1 text-right font-sans pr-[1.5rem]">{{ row.avgPrice }}</td>
          <td class="py-1 text-right font-sans pr-[0.8rem]" :class="row.type === OrderSide.BUY ? 'text-[#e0e0e0]' : 'text-[#e0e0e0]'">
            {{ row.amount }}
          </td>
          <td class="py-1 text-right font-sans" :class="row.profit.startsWith('(') ? 'text-text-secondary' : (row.profit.startsWith('+') ? 'text-brand-green' : (row.profit.startsWith('-') ? 'text-brand-red' : 'text-[#e0e0e0]'))">
            {{ row.profit }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{
  stats: Array<{
    type: OrderSide,
    count: number,
    coins: number,
    avgPrice: string,
    amount: string,
    profit: string
  }>
}>()
</script>
