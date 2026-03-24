<template>
  <div class="flex justify-between items-center bg-bg-surface border border-border-subtle rounded-[12px] py-2 px-3"
    :class="gridClass">
    <slot />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  gridClass?: string
}>()
</script>
