<template>
  <div
    class="w-[400px] max-w-full h-full min-h-0 bg-bg-base text-text-primary px-2 py-2 font-sans select-none border border-border-subtle overflow-hidden flex flex-col gap-2 relative">

    <!-- Login Overlay -->
    <div
      v-if="!auth.isAuthenticated"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-dialog-title"
      class="absolute inset-0 z-[100] bg-bg-base flex flex-col items-center justify-center p-8">
      <form
        class="w-full max-w-[280px] bg-bg-surface border border-border-subtle p-8 rounded-[12px] glass-border"
        @submit.prevent="handleLogin">
        <div class="flex flex-col items-center mb-6">
          <div class="w-12 h-12 bg-brand-green/15 border border-brand-green/35 rounded-full flex items-center justify-center mb-3">
            <LucideShieldCheck class="w-6 h-6 text-brand-green" />
          </div>
          <h2 id="login-dialog-title" class="text-lg font-bold">Terminal Login</h2>
          <p class="text-xs text-text-dim text-center mt-1">Authorized access only</p>
        </div>

        <input
          id="master-password"
          v-model="loginPassword"
          name="password"
          type="password"
          autocomplete="current-password"
          aria-label="Master Password"
          placeholder="Master Password"
          :disabled="loggingIn"
          class="w-full bg-bg-base border border-border-subtle px-4 py-2.5 rounded-[8px] mb-4 text-sm focus:border-brand-green focus-visible:outline-2 focus-visible:outline-brand-green transition-all placeholder:text-text-dim/50">

        <button
          type="submit"
          :disabled="loggingIn || !loginPassword"
          class="w-full bg-brand-green hover:brightness-110 disabled:opacity-50 text-white font-bold py-2.5 rounded-[8px] text-sm transition-all active:scale-[0.98] cursor-pointer">
          {{ loggingIn ? 'Unlocking...' : 'Unlock Terminal' }}
        </button>
        <p v-if="loginError" role="alert" class="mt-4 text-[11px] text-brand-red text-center font-medium">{{ loginError }}</p>
      </form>
    </div>

    <!-- Layout Wrapper: Renders Pages (inert while login overlay is active) -->
    <div class="flex flex-col flex-1 min-h-0" :inert="!auth.isAuthenticated">
      <slot />
    </div>

  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useAuthStore } from '~/stores/auth'
import { getStatusMessage } from '~/utils/httpErrors'

const auth = useAuthStore()
const loginPassword = ref('')
const loginError = ref('')
const loggingIn = ref(false)

const handleLogin = async () => {
  if (loggingIn.value || !loginPassword.value) return
  loggingIn.value = true
  try {
    const res = await useApiFetch<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { password: loginPassword.value }
    })
    loginPassword.value = ''
    auth.setToken(res.token)
    loginError.value = ''
  } catch (e) {
    loginError.value = getStatusMessage(e, 'Login failed')
  } finally {
    loggingIn.value = false
  }
}
</script>
