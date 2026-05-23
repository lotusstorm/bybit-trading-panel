<template>
  <div
    class="w-[400px] max-w-full h-[100dvh] min-h-0 bg-bg-base text-text-primary px-2 py-2 font-sans select-none border border-border-subtle overflow-hidden flex flex-col gap-2 relative">

    <!-- Login Overlay -->
    <div
v-if="!auth.isAuthenticated"
      class="absolute inset-0 z-[100] bg-bg-base flex flex-col items-center justify-center p-8">
      <div class="w-full max-w-[280px] bg-bg-surface border border-border-subtle p-8 rounded-[12px] glass-border">
        <div class="flex flex-col items-center mb-6">
          <div class="w-12 h-12 bg-brand-green rounded-full flex items-center justify-center mb-3">
            <LucideShieldCheck class="w-6 h-6 text-brand-green" />
          </div>
          <h2 class="text-lg font-bold">Terminal Login</h2>
          <p class="text-xs text-text-dim text-center mt-1">Authorized access only</p>
        </div>

        <input
v-model="loginPassword" type="password" placeholder="Master Password" class="w-full bg-bg-base border border-border-subtle px-4 py-2.5 rounded-[8px] mb-4 text-sm focus:border-brand-green outline-none transition-all placeholder:text-text-dim/50"
          @keyup.enter="handleLogin" >

        <button
class="w-full bg-brand-green hover:bg-brand-green text-white font-bold py-2.5 rounded-[8px] text-sm transition-all active:scale-[0.98]"
          @click="handleLogin">
          Unlock Terminal
        </button>
        <p v-if="loginError" class="mt-4 text-[11px] text-brand-red text-center font-medium">{{ loginError }}</p>
      </div>
    </div>

    <!-- Layout Wrapper: Renders Pages -->
    <slot />

  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useAuthStore } from '~/stores/auth'

const auth = useAuthStore()
const loginPassword = ref('')
const loginError = ref('')

const getStatusMessage = (error: unknown) => {
  if (
    typeof error === 'object'
    && error !== null
    && 'statusMessage' in error
    && typeof error.statusMessage === 'string'
  ) {
    return error.statusMessage
  }

  return 'Login failed'
}

const handleLogin = async () => {
  try {
    const res = await useApiFetch<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { password: loginPassword.value }
    })
    auth.setToken(res.token)
    loginError.value = ''
  } catch (e) {
    loginError.value = getStatusMessage(e)
  }
}
</script>
