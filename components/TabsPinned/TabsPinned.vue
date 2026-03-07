<template>
  <div class="flex items-center gap-2 overflow-x-auto pb-1 mt-3 scrollbar-hide no-scrollbar">
    <div v-for="pair in pinned" :key="pair"
      class="flex items-center border border-border-subtle rounded-full px-3 py-1.5 text-[11px] font-medium whitespace-nowrap group transition-all"
      :class="pair === activePair ? 'bg-bg-base' : 'bg-bg-surface'">
      <span class="cursor-pointer mr-2 transition-colors"
        :class="pair === activePair ? 'text-text-primary' : 'text-text-dim group-hover:text-text-primary'"
        @click="emit('update:activePair', pair)">
        {{ pair }}
      </span>
      <button @click.stop="unpin(pair)" class="outline-none opacity-0 group-hover:opacity-100 transition-opacity">
        <LucideX class="w-3 h-3 text-text-dim hover:text-brand-red transition-colors" />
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
