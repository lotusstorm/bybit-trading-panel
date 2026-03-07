<template>
    <Badge :class="colorClass">
        <slot name="prefix" :is-positive="props.value >= 0">{{ prefix }}</slot>
        {{ value }}
    </Badge>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Badge from '~/components/UI/Badge.vue';

const props = withDefaults(defineProps<{
    value: number
    precision?: number
}>(), {
    precision: 1,
})

const value = computed(() => {
    return Math.abs(props.value).toFixed(props.precision) + '%'
})

const prefix = computed(() => {
    return props.value >= 0 ? '+' : '-'
})

const colorClass = computed(() => {
    if (props.value === 0) return 'bg-text-dim/10 text-text-dim'
    return props.value > 0
        ? 'bg-brand-green/10 text-brand-green'
        : 'bg-brand-red/10 text-brand-red'
})
</script>
