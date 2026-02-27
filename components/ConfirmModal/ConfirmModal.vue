<template>
  <Teleport to="body">
    <div v-if="isOpen" class="fixed inset-0 bg-black/70 flex items-center justify-center z-[100] px-4 font-sans backdrop-blur-sm transition-opacity">
      <div class="bg-bg-surface border border-[#3a3a3a] rounded-lg p-5 w-full max-w-[320px] shadow-2xl animate-in zoom-in-95 duration-200">
        <h3 class="text-white text-base font-bold mb-2">{{ title }}</h3>
        <p class="text-text-secondary text-sm mb-5 leading-relaxed">{{ message }}</p>
        
        <label v-if="showCheckbox" class="flex items-center gap-2 text-xs text-text-secondary mb-5 cursor-pointer hover:text-white transition-colors">
          <input type="checkbox" v-model="dontAskAgain" class="accent-brand-green w-3.5 h-3.5" />
          Больше не спрашивать
        </label>
        
        <div class="flex justify-end gap-3">
          <button 
            @click="cancel" 
            class="px-4 py-1.5 rounded text-xs font-semibold text-text-secondary hover:text-white transition-colors bg-[#2a2a2a] hover:bg-[#3a3a3a]"
          >
            Отмена
          </button>
          <button 
            @click="confirm" 
            class="px-4 py-1.5 rounded text-xs font-semibold text-white hover:brightness-110 transition-all"
            :class="isDestructive ? 'bg-brand-red' : 'bg-brand-green'"
          >
            {{ confirmText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue'

const props = withDefaults(defineProps<{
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
