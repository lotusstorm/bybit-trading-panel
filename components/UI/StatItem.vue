<template>
  <div class="flex flex-col" :class="[alignClass, { 'border-l border-border-subtle pl-2': divider }]">
    <span v-if="label" class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">{{ label }}</span>
    <div class="flex flex-col items-center gap-1">
      <slot>
        <span class="text-[10px] font-bold" :class="valueClass">{{ value }}</span>
        <span v-if="unit" class="text-[8px] text-text-dim font-medium ml-0.5">{{ unit }}</span>
      </slot>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  label?: string;
  value?: string | number;
  valueClass?: string | Record<string, boolean>;
  unit?: string;
  divider?: boolean;
  align?: 'left' | 'center' | 'right';
}>(), {
  align: 'center',
  divider: false
});

const alignClass = computed(() => {
  if (props.align === 'left') return 'items-start';
  if (props.align === 'right') return 'items-end';
  return 'items-center';
});
</script>
