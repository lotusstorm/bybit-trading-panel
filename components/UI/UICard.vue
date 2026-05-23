<template>
  <div
class="bg-bg-surface border border-border-subtle rounded-[12px] overflow-hidden shrink-0"
    :class="[padding ? 'p-1.5' : '']">
    <div v-if="$slots.header || title" class="flex items-center justify-between mb-3">
      <slot name="header">
        <h3 v-if="title" class="text-[11px] font-bold text-text-dim uppercase tracking-wider flex items-center gap-1.5">
          <slot name="icon" />
          {{ title }}
        </h3>
      </slot>
      <slot name="extra" />
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  title?: string;
  padding?: boolean;
}>(), {
  title: '',
  padding: true
});
</script>
