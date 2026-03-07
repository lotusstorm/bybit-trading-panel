<template>
  <div
    class="flex bg-[#1e1e1e] border border-[#2a2a2a] rounded overflow-hidden text-xs font-semibold text-text-secondary">
    <button v-for="tf in TIME_FILTERS" :key="tf" class="px-3 py-1.5 hover:bg-[#2a2a2a] transition-colors"
      :class="{ 'bg-[#2a2a2a] text-white': activeFilter === tf }" @click="emit('update:activeFilter', tf)">
      {{ tf }}
    </button>
  </div>
</template>

<script setup lang="ts">
import type { TimeFilter } from '~/utils/constants'

const props = defineProps<{ activeFilter: TimeFilter }>()
const emit = defineEmits<{ (e: 'update:activeFilter', val: TimeFilter): void }>()
</script>
