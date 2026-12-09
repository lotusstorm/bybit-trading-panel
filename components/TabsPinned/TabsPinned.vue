<template>
  <div ref="rowRef" class="ui-chip-row scrollbar-hide no-scrollbar">
    <div
      v-for="pair in pinned"
      :key="pair"
      :data-pinned-pair="pair"
      class="ui-pair-chip group"
      :class="pair === activePair ? 'bg-bg-base' : 'bg-bg-surface'">
      <span
        class="cursor-pointer mr-1.5 transition-colors"
        :class="pair === activePair ? 'text-text-primary' : 'text-text-dim group-hover:text-text-primary'"
        @click="emit('update:activePair', pair)">
        {{ pair }}
      </span>
      <button
        type="button"
        class="outline-none opacity-0 group-hover:opacity-100 transition-opacity"
        :title="`Открепить ${pair}`"
        :aria-label="`Открепить ${pair}`"
        @click.stop="unpin(pair)">
        <LucideX class="w-2.5 h-2.5 text-text-dim hover:text-brand-red transition-colors" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

const props = defineProps<{
  pinned: string[],
  activePair: string
}>()

const emit = defineEmits<{
  'update:activePair': [val: string],
  unpin: [val: string]
}>()

const rowRef = ref<HTMLElement | null>(null)

watch(
  () => props.activePair,
  async (pair) => {
    await nextTick()
    const chips = rowRef.value?.querySelectorAll<HTMLElement>('[data-pinned-pair]')
    if (!chips) return
    for (const el of chips) {
      if (el.dataset.pinnedPair === pair) {
        el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
        break
      }
    }
  }
)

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
