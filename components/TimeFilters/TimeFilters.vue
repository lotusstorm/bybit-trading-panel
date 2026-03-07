<template>
  <div
    class="flex bg-bg-surface border border-border-subtle rounded-[6px] overflow-hidden text-[10px] font-bold text-text-dim shadow-sm">
    <button v-for="tf in TIME_FILTERS" :key="tf" class="px-2.5 py-1.5 transition-all text-center min-w-[32px]"
      :class="activeFilter === tf ? 'bg-bg-active text-text-primary shadow-inner' : 'hover:bg-bg-hover hover:text-text-secondary'"
      @click="emit('update:activeFilter', tf)">
      {{ tf }}
    </button>
  </div>
</template>

<script setup lang="ts">
import type { TimeFilter } from '~/utils/constants'

const props = defineProps<{ activeFilter: TimeFilter }>()
const emit = defineEmits<{ (e: 'update:activeFilter', val: TimeFilter): void }>()
</script>
