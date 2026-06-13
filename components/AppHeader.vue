<template>
  <header class="flex flex-col gap-1 z-50">
    <div class="ui-topbar">
      <div class="ui-topbar-group">
        <UIButton
v-if="showBack" :size="UI_SIZE.XS" :variant="UI_VARIANT.SECONDARY" title="Вернуться к торговой панели"
          class="ui-icon-control"
          @click="router.push('/')">
          <template #icon>
            <LucideArrowLeft />
          </template>
        </UIButton>
        <UIButton
v-else :size="UI_SIZE.XS" :variant="UI_VARIANT.SECONDARY" title="Анализ истории сделок"
          class="ui-icon-control"
          @click="router.push('/analysis/curve')">
          <template #icon>
            <LucideLineChart />
          </template>
        </UIButton>
        <UIButton
          :size="UI_SIZE.XS"
          :variant="UI_VARIANT.SECONDARY"
          title="Справка по фичам и индикаторам"
          class="ui-icon-control"
          @click="router.push('/help')">
          <template #icon>
            <LucideCircleHelp />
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
