<template>
  <header class="flex flex-col gap-2 z-50">
    <div class="flex justify-between items-center gap-2 h-9">
      <div class="flex items-center gap-2">
        <UIButton v-if="showBack" @click="router.push('/')" size="sm" variant="secondary" title="Back to Trade">
          <template #icon>
            <LucideArrowLeft class="w-3 h-3" />
          </template>
        </UIButton>
        <UIButton v-else @click="router.push('/analysis')" size="sm" variant="secondary" title="History Analysis">
          <template #icon>
            <LucideLineChart class="w-4 h-4" />
          </template>
        </UIButton>
      </div>
      <PairSelector :activePair="activePair" @update:activePair="$emit('update:activePair', $event)"
        :pinnedPairs="pinnedPairs" />
      <TimeFilters :activeFilter="activeFilter" @update:activeFilter="$emit('update:activeFilter', $event)" />
    </div>

    <!-- Pinned Pairs -->
    <TabsPinned :pinned="pinnedPairs" :activePair="activePair" @update:activePair="$emit('update:activePair', $event)"
      @unpin="$emit('unpin', $event)" />
  </header>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router';
import type { TimeFilter } from '~/utils/constants';

defineProps<{
  activePair: string;
  pinnedPairs: string[];
  activeFilter: TimeFilter;
  showBack?: boolean;
}>();

defineEmits<{
  (e: 'update:activePair', val: string): void;
  (e: 'update:activeFilter', val: TimeFilter): void;
  (e: 'unpin', val: string): void;
}>();

const router = useRouter();
</script>
