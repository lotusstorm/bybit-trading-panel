<template>
  <div class="relative w-[180px]">
    <!-- Trigger -->
    <button 
      @click="isOpen = !isOpen" 
      class="w-full flex justify-between items-center bg-[#1e1e1e] border border-[#2a2a2a] px-3 py-1.5 rounded hover:bg-[#2a2a2a] transition-colors text-sm font-medium"
      type="button"
    >
      <span>{{ activePair }}</span>
      <LucideChevronDown class="w-4 h-4 text-text-secondary" />
    </button>
    
    <!-- Dropdown -->
    <div v-if="isOpen" class="absolute top-full left-0 mt-1 w-full bg-[#1e1e1e] border border-[#2a2a2a] rounded shadow-lg z-50">
      <div class="p-2 border-b border-[#2a2a2a] flex items-center">
        <LucideSearch class="w-4 h-4 text-text-secondary mr-2" />
        <input 
          v-model="search" 
          type="text" 
          placeholder="Поиск..." 
          class="bg-transparent w-full outline-none text-sm text-[#e0e0e0]" 
        />
      </div>
      <div class="max-h-48 overflow-y-auto">
        <div 
          v-for="pair in filteredPairs" 
          :key="pair" 
          class="flex justify-between items-center px-3 py-2 hover:bg-[#2a2a2a] cursor-pointer text-sm group"
        >
          <span 
            @click="selectPair(pair)" 
            class="flex-1"
            :class="{ 'text-brand-green': pair === activePair }"
          >
            {{ pair }}
          </span>
          <button 
            @click.stop="togglePin(pair)" 
            class="outline-none"
            :class="isPinned(pair) ? 'text-brand-green' : 'text-text-secondary group-hover:text-white'"
          >
            <LucidePin class="w-3.5 h-3.5" />
          </button>
        </div>
        <div v-if="filteredPairs.length === 0" class="p-3 text-center text-xs text-text-secondary">
          Ничего не найдено
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'

const props = defineProps<{
  activePair: string
  pinnedPairs: string[]
}>()

const emit = defineEmits<{
  (e: 'update:activePair', val: string): void
  (e: 'update:pinnedPairs', val: string[]): void
}>()

const isOpen = ref(false)
const search = ref('')

// Моковые данные (позже будут браться из API/стор)
const allPairs = ['SOL/USDT', 'BTC/USDT', 'ETH/USDT', 'TON/USDT', 'SUI/USDT', 'DOG/USDT']

const filteredPairs = computed(() => {
  if (!search.value) return allPairs
  return allPairs.filter(p => p.toLowerCase().includes(search.value.toLowerCase()))
})

const selectPair = (pair: string) => {
  emit('update:activePair', pair)
  isOpen.value = false
}

const togglePin = (pair: string) => {
  const currentPinned = props.pinnedPairs || []
  if (currentPinned.includes(pair)) {
    emit('update:pinnedPairs', currentPinned.filter(p => p !== pair))
  } else {
    emit('update:pinnedPairs', [...currentPinned, pair])
  }
}

const isPinned = (pair: string) => (props.pinnedPairs || []).includes(pair)
</script>
