<template>
  <div class="relative w-[180px]">
    <!-- Trigger -->
    <button @click="isOpen = !isOpen"
      class="w-full flex justify-between items-center bg-bg-surface border border-border-subtle px-3 py-1.5 rounded-[6px] hover:bg-bg-hover transition-all text-sm font-medium shadow-sm group"
      type="button">
      <span class="text-text-primary group-hover:text-white transition-colors">{{ activePair }}</span>
      <LucideChevronDown class="w-4 h-4 text-text-dim group-hover:text-text-secondary transition-all"
        :class="{ 'rotate-180': isOpen }" />
    </button>

    <!-- Dropdown -->
    <div v-if="isOpen"
      class="absolute top-full left-0 mt-1.5 w-full bg-bg-surface border border-border-strong rounded-[6px] shadow-2xl z-50 overflow-hidden backdrop-blur-xl">
      <div class="p-2 border-b border-border-subtle flex items-center bg-white/[0.02]">
        <LucideSearch class="w-3.5 h-3.5 text-text-dim mr-2" />
        <input v-model="search" type="text" placeholder="Search..."
          class="bg-transparent w-full outline-none text-xs text-text-primary placeholder:text-text-dim" />
      </div>
      <div class="max-h-48 overflow-y-auto custom-scrollbar">
        <div v-for="pair in filteredPairs" :key="pair"
          class="flex justify-between items-center px-3 py-2 hover:bg-white/[0.05] cursor-pointer text-[13px] group transition-colors">
          <span @click="selectPair(pair)" class="flex-1 font-medium transition-colors"
            :class="{ 'text-brand-green': pair === activePair, 'text-text-secondary hover:text-text-primary': pair !== activePair }">
            {{ pair }}
          </span>
          <button @click.stop="togglePin(pair)" class="outline-none p-1 rounded-full hover:bg-white/5 transition-all"
            :class="isPinned(pair) ? 'text-brand-green' : 'text-text-dim group-hover:text-text-secondary'">
            <LucidePin class="w-3 h-3" />
          </button>
        </div>
        <div v-if="filteredPairs.length === 0" class="p-4 text-center text-xs text-text-dim italic">
          No matches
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
const marketStore = useMarketStore()
const search = ref('')

// Available pairs from store
const allPairs = computed(() => marketStore.availablePairs)

const filteredPairs = computed(() => {
  if (!search.value) return allPairs.value
  return allPairs.value.filter(p => p.toLowerCase().includes(search.value.toLowerCase()))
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
