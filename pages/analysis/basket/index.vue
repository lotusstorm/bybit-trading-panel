<template>
  <div />
</template>

<script setup lang="ts">
import { getAnalysisBasketPath } from '~/utils/analysisRoutes';

await navigateTo(getAnalysisBasketPath('overview'), { replace: true });
</script>
