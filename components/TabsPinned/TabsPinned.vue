<template>
  <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-hide no-scrollbar">
    <div
v-for="pair in pinned" :key="pair"
      class="flex h-6 items-center border border-border-subtle rounded-full px-2 text-[9px] font-medium whitespace-nowrap group transition-all"
      :class="pair === activePair ? 'bg-bg-base' : 'bg-bg-surface'">
      <span
class="cursor-pointer mr-1.5 transition-colors"
        :class="pair === activePair ? 'text-text-primary' : 'text-text-dim group-hover:text-text-primary'"
        @click="emit('update:activePair', pair)">
        {{ pair }}
      </span>
      <button class="outline-none opacity-0 group-hover:opacity-100 transition-opacity" @click.stop="unpin(pair)">
        <LucideX class="w-2.5 h-2.5 text-text-dim hover:text-brand-red transition-colors" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  pinned: string[],
  activePair: string
}>()

const emit = defineEmits<{
  'update:activePair': [val: string],
  unpin: [val: string]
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
