<template>
  <UICard :padding="false" class="basket-section-nav">
    <button
      v-for="item in items"
      :key="item.id"
      class="basket-section-button"
      :class="[{ active: item.id === modelValue }, item.tone ? `tone-${item.tone}` : 'tone-muted']"
      type="button"
      :title="item.title"
      @click="emit('update:modelValue', item.id)"
    >
      <span class="basket-section-head">
        <span class="basket-section-dot" />
        <strong>{{ item.label }}</strong>
      </span>
      <span class="basket-section-value">{{ item.value }}</span>
      <small>{{ item.detail }}</small>
    </button>
  </UICard>
</template>

<script setup lang="ts">
interface BasketSectionNavItem {
  id: string;
  label: string;
  value: string;
  detail: string;
  title?: string;
  tone?: 'green' | 'red' | 'blue' | 'amber' | 'muted';
}

defineProps<{
  modelValue: string;
  items: BasketSectionNavItem[];
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void;
}>();
</script>

<style scoped>
.basket-section-nav {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  padding: 3px;
}

.basket-section-button {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  padding: 7px 8px;
  border-radius: 8px;
  color: var(--color-text-muted);
  text-align: left;
  transition: background 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}

.basket-section-button:hover {
  background: var(--color-bg-surface-hover);
  color: var(--color-text-primary);
}

.basket-section-button.active {
  background: var(--color-bg-base);
  box-shadow: inset 0 0 0 1px var(--active-border, var(--color-border-subtle));
  color: var(--color-text-primary);
}

.basket-section-head {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
}

.basket-section-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--active-border, var(--color-text-muted));
}

.basket-section-head strong,
.basket-section-value,
.basket-section-button small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.basket-section-head strong {
  font-size: 9px;
  font-weight: 800;
  line-height: 1.1;
  text-transform: uppercase;
}

.basket-section-value {
  color: var(--color-text-primary);
  font-size: 11px;
  font-weight: 800;
  line-height: 1.15;
}

.basket-section-button small {
  color: var(--color-text-muted);
  font-size: 8px;
  font-weight: 700;
  line-height: 1.15;
}

.tone-green {
  --active-border: color-mix(in srgb, var(--color-brand-green) 50%, transparent);
}

.tone-red {
  --active-border: color-mix(in srgb, var(--color-brand-red) 55%, transparent);
}

.tone-blue {
  --active-border: color-mix(in srgb, var(--color-brand-blue) 50%, transparent);
}

.tone-amber {
  --active-border: color-mix(in srgb, #fbbf24 55%, transparent);
}

.tone-muted {
  --active-border: var(--color-border-subtle);
}

@media (max-width: 430px) {
  .basket-section-nav {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
