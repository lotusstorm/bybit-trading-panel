import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useAuthStore = defineStore('auth', () => {
    const token = ref<string | null>(null)

    const readStoredToken = (): string | null => {
        try {
            return localStorage.getItem('auth_token')
        } catch {
            return null
        }
    }

    if (import.meta.client) {
        token.value = readStoredToken()
        window.addEventListener('storage', (event) => {
            if (event.key === 'auth_token') {
                token.value = event.newValue
            } else if (event.key === null) {
                token.value = null
            }
        })
    }

    const setToken = (newToken: string) => {
        token.value = newToken
        if (import.meta.client) {
            try {
                localStorage.setItem('auth_token', newToken)
            } catch {
                // Ignore quota or restricted storage errors
            }
        }
    }

    const logout = () => {
        token.value = null
        if (import.meta.client) {
            try {
                localStorage.removeItem('auth_token')
            } catch {
                // Ignore restricted storage errors
            }
        }
    }

    const syncFromStorage = () => {
        if (!import.meta.client) return
        const nextToken = readStoredToken()
        if (token.value !== nextToken) {
            token.value = nextToken
        }
    }

    // Only used for local cache names. The server verifies the signature and account on each request.
    const storageId = computed(() => {
        if (!token.value) return ''
        try {
            const encoded = token.value.split('.')[1] ?? ''
            const { scope } = JSON.parse(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')))
            return typeof scope === 'string' && /^[a-z0-9_-]+$/.test(scope) ? scope : ''
        } catch {
            return ''
        }
    })
    const isAuthenticated = computed(() => Boolean(storageId.value))

    return { token, storageId, setToken, logout, syncFromStorage, isAuthenticated }
})
