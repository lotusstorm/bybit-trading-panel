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
        <div 
          class="flex items-center justify-center w-[60px] text-[10px] text-white"
          :class="order.type === OrderSide.SELL ? 'bg-brand-red' : 'bg-brand-green'"
        >
          {{ order.type }}
        </div>
        
        <!-- Лимитная цена -->
        <div class="flex items-center justify-center w-[80px] bg-bg-dark">
          <input 
            type="text" 
            :value="editingOrders.get(order.id)?.price"
            @input="(e) => updatePrice(order.id, (e.target as HTMLInputElement).value)"
            class="bg-transparent text-[11px] text-center w-full outline-none text-white font-sans" 
            title="Limit Price"
          />
        </div>
        
        <!-- Количество монет -->
        <div 
          class="flex items-center justify-center w-[40px] text-[11px] text-white"
          :class="order.type === OrderSide.SELL ? 'bg-brand-red' : 'bg-brand-green'"
        >
          <input
            type="text" 
            :value="editingOrders.get(order.id)?.qty"
            @input="(e) => updateQty(order.id, (e.target as HTMLInputElement).value)"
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
          <div v-if="isDirty(order.id)" class="flex items-center gap-1">
            <button 
              @click="cancelEdit(order.id)" 
              class="text-text-secondary hover:text-white text-[10px] font-bold uppercase transition-colors outline-none px-1 py-0.5"
              title="Cancel Edits"
            >
              Cancel
            </button>
            <button 
              @click="saveOrder(order.id)" 
              class="bg-[#2a2a2a] text-brand-green hover:bg-[#3a3a3a] hover:text-white text-[10px] font-bold uppercase transition-colors outline-none px-1.5 py-0.5 rounded-[3px]"
              title="Save Edits"
            >
              Save
            </button>
          </div>
          
          <!-- Иначе показываем крестик удаления -->
          <button 
            @click="emit('cancel', order.id)" 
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

const provider = useTradingProvider()

const props = defineProps<{
  orders: Array<{
    id: string,
    type: OrderSide,
    price: string,
    qty: string,
    estProfit: string
  }>,
  avgBuyPrice: number,
  avgSellPrice: number,
  activeTab: OrderSide,
  netCoins: number,
  activePair: string
}>()

const emit = defineEmits<{
  (e: 'order-updated'): void,
  (e: 'cancel', id: string): void
}>()

const showAll = ref(false)

const filteredOrders = computed(() => {
  // 1. Сначала фильтруем по текущему типу (BUY/SELL)
  const typedOrders = props.orders.filter(o => o.type === props.activeTab)
  
  // 2. Если включено "Show All", возвращаем все ордера этого типа
  if (showAll.value) return typedOrders
  
  // 3. Если "Show Matching", фильтруем только те, что покрывают netCoins
  let accumulatedCoins = 0
  const result = []
  
  for (const order of typedOrders) {
    result.push(order)
    accumulatedCoins += parseFloat(order.qty) || 0
    if (accumulatedCoins >= props.netCoins) break
  }
  
  return result
})

// Храним оригинальные значения для отмены изменений
const originalOrders = ref(new Map<string, { price: string, qty: string }>())
// Храним текущие (редактируемые) значения
const editingOrders = ref(new Map<string, { price: string, qty: string }>())

// Инициализируем стейт
watch(() => props.orders, (newOrders) => {
  newOrders.forEach(order => {
    if (!originalOrders.value.has(order.id)) {
      originalOrders.value.set(order.id, { price: order.price, qty: order.qty })
      editingOrders.value.set(order.id, { price: order.price, qty: order.qty })
    }
  })
}, { immediate: true, deep: true })

// Валидация ввода (только цифры и одна точка)
const validateNumber = (val: string): string => {
  if (!val) return ''
  // Разрешаем только цифры и точку
  let cleaned = val.replace(/[^0-9.]/g, '')
  // Оставляем только первую точку
  const parts = cleaned.split('.')
  if (parts.length > 2) {
    cleaned = parts[0] + '.' + parts.slice(1).join('')
  }
  return cleaned
}

const updatePrice = (id: string, val: string) => {
  const current = editingOrders.value.get(id)
  if (current) {
    current.price = validateNumber(val)
  }
}

const updateQty = (id: string, val: string) => {
  const current = editingOrders.value.get(id)
  if (current) {
    current.qty = validateNumber(val)
  }
}

// Динамический расчет профита во время редактирования
const getEstProfit = (order: { id: string, type: OrderSide, price: string, qty: string, estProfit: string }) => {
  const currentPrice = parseFloat(editingOrders.value.get(order.id)?.price ?? order.price) || 0
  const currentQty = parseFloat(editingOrders.value.get(order.id)?.qty ?? order.qty) || 0
  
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

// Проверить, были ли изменения в ордере
const isDirty = (id: string) => {
  const orig = originalOrders.value.get(id)
  const edit = editingOrders.value.get(id)
  if (!orig || !edit) return false
  return orig.price !== edit.price || orig.qty !== edit.qty
}

const saveOrder = async (id: string) => {
  const edit = editingOrders.value.get(id)
  if (edit) {
    const success = await provider.editOrder(props.activePair, id, edit.price, edit.qty)
    if (success) {
      emit('order-updated')
      originalOrders.value.set(id, { ...edit })
      
      const order = props.orders.find(o => o.id === id)
      if (order) {
        order.price = edit.price
        order.qty = edit.qty
      }
    }
  }
}

const cancelEdit = (id: string) => {
  const orig = originalOrders.value.get(id)
  if (orig) {
    // Сбрасываем изменения
    editingOrders.value.set(id, { ...orig })
  }
}
</script>
