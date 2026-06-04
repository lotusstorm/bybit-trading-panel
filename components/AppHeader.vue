<template>
  <header class="flex flex-col gap-1 z-50">
    <div class="flex justify-between items-center gap-1.5 h-7">
      <div class="flex items-center gap-1.5">
        <UIButton
v-if="showBack" :size="UI_SIZE.XS" :variant="UI_VARIANT.SECONDARY" title="Back to Trade"
          class="h-7 w-8 px-0"
          @click="router.push('/')">
          <template #icon>
            <LucideArrowLeft class="w-3.5 h-3.5" />
          </template>
        </UIButton>
        <UIButton
v-else :size="UI_SIZE.XS" :variant="UI_VARIANT.SECONDARY" title="History Analysis"
          class="h-7 w-8 px-0"
          @click="router.push('/analysis')">
          <template #icon>
            <LucideLineChart class="w-3.5 h-3.5" />
          </template>
        </UIButton>
      </div>
      <PairSelector
:active-pair="activePair" :pinned-pairs="pinnedPairs"
        @update:active-pair="$emit('update:activePair', $event)" @update:pinned-pairs="$emit('update:pinnedPairs', $event)" />
      <TimeFilters :active-filter="activeFilter" @update:active-filter="$emit('update:activeFilter', $event)" />
    </div>

    <!-- Pinned Pairs -->
    <TabsPinned
:pinned="pinnedPairs" :active-pair="activePair" @update:active-pair="$emit('update:activePair', $event)"
      @unpin="$emit('unpin', $event)" />
  </header>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router';
import type { TimeFilter } from '~/utils/constants';
import { UI_VARIANT, UI_SIZE } from '~/types/ui';

defineProps<{
  activePair: string;
  pinnedPairs: string[];
  activeFilter: TimeFilter;
  showBack?: boolean;
}>();

defineEmits<{
  'update:activePair': [val: string];
  'update:activeFilter': [val: TimeFilter];
  'update:pinnedPairs': [val: string[]];
  unpin: [val: string];
}>();

const router = useRouter();
</script>
