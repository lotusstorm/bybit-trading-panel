<template>
  <div
class="flex justify-between items-center bg-bg-surface border border-border-subtle rounded-[10px] p-1 shrink-0"
    :class="gridClass">
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  gridClass?: string
}>()
</script>
