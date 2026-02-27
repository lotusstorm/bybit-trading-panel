<template>
  <div class="flex items-center gap-2 overflow-x-auto pb-1 mt-3 scrollbar-hide">
    <div 
      v-for="pair in pinned" 
      :key="pair" 
      class="flex items-center bg-transparent border border-[#3a3a3a] rounded-full px-3 py-1.5 text-[11px] font-medium whitespace-nowrap group transition-colors hover:border-[#4a4a4a]"
    >
      <span 
        class="cursor-pointer mr-2 text-[#e0e0e0] hover:text-white transition-colors"
        @click="emit('update:activePair', pair)"
      >
        {{ pair }}
      </span>
      <button 
        @click.stop="unpin(pair)" 
        class="outline-none"
      >
        <LucideX class="w-3.5 h-3.5 text-text-secondary cursor-pointer hover:text-brand-red transition-colors" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{
  pinned: string[],
  activePair: string
}>()

const emit = defineEmits<{
  (e: 'update:activePair', val: string): void,
  (e: 'unpin', val: string): void
}>()

const unpin = (pair: string) => {
  emit('unpin', pair)
}
</script>

<style scoped>
/* Убираем видимый скроллбар для аккуратного вида */
.scrollbar-hide::-webkit-scrollbar {
  display: none;
}
.scrollbar-hide {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
