<template>
  <div
    class="flex bg-bg-surface border border-border-subtle rounded-[6px] overflow-hidden text-[10px] font-bold text-text-dim h-[30px]">
    <button v-for="tf in TIME_FILTERS" :key="tf" class="px-2.5 py-1.5 transition-all text-center min-w-[42px]"
      :class="activeFilter === tf ? 'bg-bg-base text-text-primary' : 'hover:bg-bg-surface hover:text-text-dim'"
      @click="emit('update:activeFilter', tf)">
      {{ tf }}
    </button>
    <div
      class="flex items-center min-w-[40px] border-l border-border-subtle transition-all focus-within:bg-bg-base focus-within:text-text-primary"
      :class="!isStandardFilter ? 'bg-bg-base text-text-primary' : 'hover:bg-bg-surface hover:text-text-dim'">
      <input v-model="customDaysInput" type="number"
        class="w-full bg-transparent text-center outline-none px-2 py-1.5 hide-arrows placeholder:text-text-dim/50"
        placeholder="Days" @keyup.enter="applyCustom" @blur="applyCustom" />
      <span class="pr-2 text-text-dim" v-if="customDaysInput">d</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { TIME_FILTERS, type TimeFilter } from '~/utils/constants'

const props = defineProps<{ activeFilter: TimeFilter }>()
const emit = defineEmits<{ (e: 'update:activeFilter', val: TimeFilter): void }>()

const customDaysInput = ref('')

const isStandardFilter = computed(() => {
  return (TIME_FILTERS as readonly string[]).includes(props.activeFilter)
})

watch(() => props.activeFilter, (newVal) => {
  if (isStandardFilter.value) {
    customDaysInput.value = ''
  } else {
    customDaysInput.value = newVal.replace('d', '')
  }
}, { immediate: true })

const applyCustom = () => {
  if (customDaysInput.value && !isNaN(Number(customDaysInput.value))) {
    emit('update:activeFilter', `${customDaysInput.value}d`)
  }
}
</script>

<style scoped>
.hide-arrows::-webkit-outer-spin-button,
.hide-arrows::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.hide-arrows {
  -moz-appearance: textfield;
}
</style>
