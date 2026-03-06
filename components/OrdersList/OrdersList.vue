<template>
  <div class="mt-2 pb-6">
    <!-- Кнопка Cancel All & Toggle Filter -->
    <div class="flex justify-between items-center mb-2 gap-2">
      <button 
        @click="showAll = !showAll"
        class="text-[10px] uppercase px-2 py-1 rounded-[3px] border transition-colors"
        :class="showAll ? 'bg-bg-dark border-text-secondary text-text-secondary' : 'bg-[#1a1a1a] border-[#2a2a2a] text-white'"
      >
        {{ showAll ? 'Show Matching' : 'Show All' }}
      </button>
      <button class="bg-brand-red text-white text-[10px] uppercase transition-opacity px-2 py-1 rounded-[3px]">
        Cancel All
      </button>
    </div>
    
    <!-- Карточки списка ордеров -->
    <div class="flex flex-col gap-[2px]">
      <div 
        v-for="order in filteredOrders" 
        :key="order.id" 
        class="flex items-stretch border h-[26px]"
        :class="order.type === OrderSide.SELL ? 'border-brand-red' : 'border-brand-green'"
      >
        <!-- Тип ордера -->
        <button 
          class="flex items-center justify-between w-[100px] text-[10px] text-white px-2 cursor-pointer"
          :class="order.type === OrderSide.SELL ? 'bg-brand-red' : 'bg-brand-green'"
          @click="sellOrder(order)"
        >
          {{ order.type }}<span>({{ getPotentialProfit(order) }})</span>
        </button>
        
        <!-- Лимитная цена -->
        <div class="flex items-center justify-center w-[80px] bg-bg-dark">
          <input 
            type="number"
            :value="order.price"
            @input="updatePrice(order, $event)"
            class="bg-transparent text-[11px] text-center w-full outline-none text-white font-sans" 
            title="Limit Price"
          />
        </div>
        
        <!-- Количество монет -->
        <div 
          class="flex items-center justify-center w-[80px] text-[11px] text-white"
          :class="order.type === OrderSide.SELL ? 'bg-brand-red' : 'bg-brand-green'"
        >
          <input
            type="number"
            :value="order.qty"
            @input="updateQty(order, $event)"
            class="bg-transparent text-[11px] text-center w-full outline-none text-white font-sans" 
            title="Quantity"
          />
        </div>
        
        <!-- Ожидаемая прибыль в USD и Кнопки действий -->
        <div class="flex-1 flex items-center justify-between bg-bg-dark px-2">
          
          <div 
            class="text-[11px] font-sans"
            :class="getEstProfit(order).startsWith('+') ? 'text-brand-green' : 'text-brand-red'"
          >
            {{ getEstProfit(order) }}
          </div>
          
          <!-- Если поля изменены, показываем Сохранить / Отменить вместо крестика -->
          <div v-if="isDirty(order)" class="flex items-center gap-1">
            <button 
              @click="cancelEdit(order)" 
              class="text-text-secondary hover:text-white text-[10px] font-bold uppercase transition-colors outline-none px-1 py-0.5"
              title="Cancel Edits"
            >
              Cancel
            </button>
            <button 
              @click="saveOrder(order)" 
              class="bg-[#2a2a2a] text-brand-green hover:bg-[#3a3a3a] hover:text-white text-[10px] font-bold uppercase transition-colors outline-none px-1.5 py-0.5 rounded-[3px]"
              title="Save Edits"
            >
              Save
            </button>
          </div>
          
          <!-- Иначе показываем крестик удаления -->
          <button 
            @click="cancelOrder(order.id)" 
            title="Cancel Order" 
            class="text-text-secondary hover:text-brand-red transition-colors outline-none flex items-center justify-center"
          >
            <LucideX class="w-4 h-4" />
          </button>
          
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { useTradingProvider } from '../../services/api'
import { OrderSide } from '../../utils/constants'

type Order = {
  id: string,
  type: OrderSide,
  price: number,
  qty: number,
  estProfit: number
}

const provider = useTradingProvider()

const props = defineProps<{
  orders: Array<Order>,
  avgBuyPrice: number,
  avgSellPrice: number,
  activeTab: OrderSide,
  netCoins: number,
  activePair: string,
  price: number
}>()

const emit = defineEmits<{
  // (e: 'order-updated'): void,
  (e: 'cancel', id: string): void
  (e: 'sell', order: Order): void
}>()

const showAll = ref(false)

const filteredOrders = computed(() => {
  // 3. Если "Show Matching", фильтруем только те, что покрывают netCoins
  let accumulatedCoins = 0
  const result = []

  for (const order of props.orders) {
    if (order.type === props.activeTab) {
      if (showAll.value) {
        result.push(order)
      } else if (
        props.avgBuyPrice <= order.price
        && accumulatedCoins <= props.netCoins
      ) {
        result.push(order)
        accumulatedCoins += order.qty || 0
      }
    }
  }

  return result
})

const originalOrder = ref<Order | null>(null)

const updatePrice = (order: Order, event: Event) => {
  if (originalOrder.value?.id !== order.id) {
    originalOrder.value = {...order}
  }
  order.price = Number((event.target as HTMLInputElement).value)
}

const updateQty = (order: Order, event: Event) => {
  if (originalOrder.value?.id !== order.id) {
    originalOrder.value = {...order}
  }
  order.qty = Number((event.target as HTMLInputElement).value)
}

const getProfit = (order: Order, currentQty: number, currentPrice: number) => {
  if (currentPrice === 0 || currentQty === 0) return '+0.00'
  
  let profit = 0
  
  // Для SELL ордера профит = (Цена ордера на продажу - Средняя цена покупки) * количество монет
  if (order.type === OrderSide.SELL) {
    profit = (currentPrice - props.avgBuyPrice) * currentQty
  } 
  // Для BUY ордера профит = (Средняя цена продажи - Цена ордера на покупку) * количество монет
  else {
    profit = (props.avgSellPrice - currentPrice) * currentQty
  }
  
  const prefix = profit >= 0 ? '+' : ''
  return `${prefix}${profit.toFixed(2)}`
}

// Динамический расчет профита во время редактирования
const getEstProfit = (order: Order) => {
  return getProfit(order, order.qty, order.price)
}

const getPotentialProfit = (order: Order) => {
  return getProfit(order, order.qty, props.price);
}

// Проверить, были ли изменения в ордере
const isDirty = (order: Order) => {
  if (!originalOrder.value) return false
  return originalOrder.value.id === order.id && (originalOrder.value.price !== order.price || originalOrder.value.qty !== order.qty)
}

const saveOrder = async (order: Order) => {
  if (originalOrder.value) {
    const success = await provider.editOrder(props.activePair, order.id, originalOrder.value.price, originalOrder.value.qty)
    if (success) {
      // emit('order-updated')
      originalOrder.value = null
    }
  }
}

const sellOrder = async (order: Order) => {
  if (order) {
    // const success = await provider.createOrder(props.activePair, OrderSide.SELL, order.qty, order.price)
    // if (success) {
    //   emit('order-updated')
    // }
  }
}

const cancelOrder = async (id: string) => {
  if (confirm('Cancel order?')) {
    const success = await provider.cancelOrder(props.activePair, id)
    if (success) {
       // refreshData() // Store will be updated by WS
    }
  }
}

const cancelEdit = (order: Order) => {
  if (originalOrder.value) {
    // Сбрасываем изменения
    order.price = originalOrder.value.price
    order.qty = originalOrder.value.qty
    originalOrder.value = null
  }
}
</script>
