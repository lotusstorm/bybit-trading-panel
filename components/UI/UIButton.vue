<template>
  <button
    :type="type"
    :class="[
      'inline-flex items-center justify-center gap-2 rounded-[8px] font-bold uppercase transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed',
      sizeClasses,
      variantClasses
    ]"
    :disabled="loading || disabled"
    @click="$emit('click', $event)"
  >
    <LucideLoader2 v-if="loading" class="w-4 h-4 animate-spin" />
    <slot v-else name="icon" />
    <slot />
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { type UIVariant, type UISize, UI_VARIANT, UI_SIZE } from '~/types/ui';

const props = withDefaults(defineProps<{
  type?: 'button' | 'submit' | 'reset';
  variant?: UIVariant;
  size?: UISize;
  loading?: boolean;
  disabled?: boolean;
}>(), {
  type: 'button',
  variant: UI_VARIANT.SECONDARY,
  size: UI_SIZE.MD,
  loading: false,
  disabled: false
});

defineEmits<{
  (e: 'click', event: MouseEvent): void;
}>();

const variantClasses = computed(() => {
  switch (props.variant) {
    case UI_VARIANT.PRIMARY:
      return 'bg-brand-blue text-white hover:bg-brand-blue/90';
    case UI_VARIANT.SUCCESS:
      return 'bg-brand-green text-white hover:bg-brand-green/90';
    case UI_VARIANT.DANGER:
      return 'bg-brand-red text-white hover:bg-brand-red/90';
    case UI_VARIANT.GHOST:
      return 'bg-transparent text-text-dim hover:text-text-primary hover:bg-white/5';
    case UI_VARIANT.SECONDARY:
    default:
      return 'bg-bg-surface text-text-primary border border-border-subtle hover:border-text-dim hover:bg-bg-surface-hover';
  }
});

const sizeClasses = computed(() => {
  switch (props.size) {
    case UI_SIZE.XS:
      return 'h-6 px-2 text-[9px]';
    case UI_SIZE.SM:
      return 'h-7 px-2.5 text-[10px]';
    case UI_SIZE.LG:
      return 'h-9 px-4 text-[12px]';
    case UI_SIZE.MD:
    default:
      return 'h-8 px-3 text-[11px]';
  }
});
</script>
