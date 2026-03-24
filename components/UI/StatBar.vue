<template>
  <div class="flex justify-between items-center bg-bg-surface border border-border-subtle rounded-[8px] py-1.5 px-2"
    :class="gridClass">
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  gridClass?: string
}>()
</script>
