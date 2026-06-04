<template>
  <div class="flex flex-col" :class="[alignClass, { 'border-l border-border-subtle pl-1': divider }]">
    <div class="flex items-center justify-between w-full mb-0.5">
      <span v-if="label" class="text-[8px] uppercase font-bold text-text-dim tracking-widest">{{ label }}</span>
      <slot name="extra"/>
    </div>
    <div class="flex items-baseline gap-1">
      <slot name="prefix">
        <span v-if="prefix" class="text-[8px] text-text-dim font-medium">{{ prefix }}</span>
      </slot>

      <slot>
        <span class="text-[11px] font-bold tracking-tight" :class="valueClass">
          {{ value }}
        </span>
      </slot>

      <slot name="suffix">
        <span v-if="unit || suffix" class="text-[8px] text-text-dim font-medium">{{ unit || suffix }}</span>
      </slot>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { type UIAlign, UI_ALIGN } from '~/types/ui';

const props = withDefaults(defineProps<{
  label?: string;
  value?: string | number;
  valueClass?: string | Record<string, boolean> | string[];
  unit?: string;
  suffix?: string;
  prefix?: string;
  divider?: boolean;
  align?: UIAlign;
}>(), {
  label: '',
  value: '',
  valueClass: '',
  unit: '',
  suffix: '',
  prefix: '',
  align: UI_ALIGN.CENTER,
  divider: false
});

const alignClass = computed(() => {
  if (props.align === UI_ALIGN.LEFT) return 'items-start';
  if (props.align === UI_ALIGN.RIGHT) return 'items-end';
  return 'items-center';
});
</script>
