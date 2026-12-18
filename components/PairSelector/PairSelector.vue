<template>
  <div ref="rootRef" class="relative w-[132px]">
    <!-- Trigger -->
    <button
      class="ui-control-sm w-full flex justify-between items-center bg-bg-surface border border-border-subtle px-2 rounded-[6px] hover:bg-bg-surface transition-all text-[13px] font-medium group"
      type="button"
      @click="toggleOpen">
      <span class="text-text-primary group-hover:text-white transition-colors truncate">{{ activePair }}</span>
      <LucideChevronDown
        class="w-3.5 h-3.5 text-text-dim group-hover:text-text-dim transition-all shrink-0"
        :class="{ 'rotate-180': isOpen }" />
    </button>

    <!-- Dropdown -->
    <div
      v-if="isOpen"
      class="absolute top-full left-0 mt-1 min-w-[172px] w-full bg-bg-surface border border-border-subtle rounded-[6px] z-50 overflow-hidden shadow-xl"
      @keydown.escape.stop="closeDropdown">
      <div class="p-1.5 border-b border-border-subtle focus-within:border-brand-green flex items-center bg-white/[0.02] transition-colors">
        <LucideSearch class="w-3.5 h-3.5 text-text-dim mr-2 shrink-0" />
        <input
          ref="searchInputRef"
          v-model="search"
          type="text"
          aria-label="Поиск торговой пары"
          placeholder="Search..."
          class="bg-transparent w-full outline-none text-xs text-text-primary placeholder:text-text-dim">
      </div>
      <div class="max-h-48 overflow-y-auto">
        <div
          v-for="pair in filteredPairs"
          :key="pair"
          class="flex justify-between items-center px-2 py-1.5 hover:bg-white/[0.05] text-[12px] group transition-colors">
          <button
            type="button"
            class="flex-1 text-left font-medium transition-colors truncate cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-brand-green"
            :class="{ 'text-brand-green': pair === activePair, 'text-text-dim hover:text-text-primary': pair !== activePair }"
            @click="selectPair(pair)">
            {{ pair }}
          </button>
          <button
            type="button"
            class="p-0.5 rounded-full hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-brand-green transition-all shrink-0 cursor-pointer"
            :class="isPinned(pair) ? 'text-brand-green' : 'text-text-dim group-hover:text-text-dim'"
            :title="isPinned(pair) ? `Открепить ${pair}` : `Закрепить ${pair}`"
            :aria-label="isPinned(pair) ? `Открепить ${pair}` : `Закрепить ${pair}`"
            @click.stop="togglePin(pair)">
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
import { computed, nextTick, ref } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { getLegacyCoinAliases } from '~/utils/constants'

const props = defineProps<{
  activePair: string
  pinnedPairs: string[]
}>()

const emit = defineEmits<{
  (e: 'update:activePair', val: string): void
  (e: 'update:pinnedPairs', val: string[]): void
}>()

const rootRef = ref<HTMLElement | null>(null)
const searchInputRef = ref<HTMLInputElement | null>(null)
const isOpen = ref(false)
const marketStore = useMarketStore()
const config = useRuntimeConfig()
const legacyAliases = getLegacyCoinAliases(config.public.exchange || 'bybit')
const search = ref('')

const closeDropdown = () => {
  isOpen.value = false
  search.value = ''
}

const toggleOpen = () => {
  if (isOpen.value) {
    closeDropdown()
  } else {
    isOpen.value = true
    void nextTick(() => searchInputRef.value?.focus())
  }
}

onClickOutside(rootRef, () => {
  if (isOpen.value) closeDropdown()
})

// Available pairs from store
const allPairs = computed(() => marketStore.availablePairs)

const filteredPairs = computed(() => {
  if (!search.value) return allPairs.value
  const q = search.value.trim().toLowerCase()
  const aliasTarget = legacyAliases[q.toUpperCase()]?.toLowerCase()
  return allPairs.value.filter((p) => {
    const lower = p.toLowerCase()
    return lower.includes(q) || (aliasTarget ? lower.startsWith(`${aliasTarget}/`) : false)
  })
})

const selectPair = (pair: string) => {
  emit('update:activePair', pair)
  closeDropdown()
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
