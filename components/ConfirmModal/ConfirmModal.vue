<template>
  <Teleport to="body">
    <div
v-if="isOpen"
      class="fixed inset-0 bg-black/70 flex items-center justify-center z-[100] px-4 font-sans transition-opacity">
      <div
        class="bg-bg-surface border border-border-subtle rounded-lg p-5 w-full max-w-[380px] animate-in zoom-in-95 duration-200">
        <h3 class="text-text-primary text-base font-bold mb-2">{{ title }}</h3>
        <div class="mb-5">
          <slot>
            <p class="text-text-dim text-sm leading-relaxed whitespace-pre-line">{{ message }}</p>
          </slot>
        </div>

        <label
v-if="showCheckbox"
          class="flex items-center gap-2 text-xs text-text-dim mb-5 cursor-pointer hover:text-white transition-colors">
          <input v-model="dontAskAgain" type="checkbox" class="accent-brand-green w-3.5 h-3.5" >
          Больше не спрашивать
        </label>

        <div class="flex justify-end gap-3">
          <button
class="px-4 py-1.5 rounded text-xs font-semibold text-text-dim hover:text-text-primary transition-colors bg-bg-surface hover:bg-bg-surface"
            @click="cancel">
            Отмена
          </button>
          <button
class="px-4 py-1.5 rounded text-xs font-semibold text-white hover:brightness-110 transition-all"
            :class="isDestructive ? 'bg-brand-red' : 'bg-brand-green'"
            @click="confirm">
            {{ confirmText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue'

withDefaults(defineProps<{
  isOpen: boolean
  title: string
  message: string
  confirmText?: string
  isDestructive?: boolean
  showCheckbox?: boolean
}>(), {
  confirmText: 'Подтвердить',
  isDestructive: true,
  showCheckbox: false
})

const emit = defineEmits<{
  (e: 'confirm', dontAsk: boolean): void
  (e: 'cancel'): void
}>()

const dontAskAgain = ref(false)

const confirm = () => {
  emit('confirm', dontAskAgain.value)
}

const cancel = () => {
  emit('cancel')
}
</script>
