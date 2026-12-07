<template>
  <div />
</template>

<script setup lang="ts">
import { onMounted } from 'vue'

onMounted(() => {
  void navigateTo('/', { replace: true })
})
</script>
