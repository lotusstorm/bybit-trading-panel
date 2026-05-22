import crypto from 'node:crypto'
import type { H3Event } from 'h3'
import { signToken } from '~/server/utils/jwt'

const WINDOW_MS = 60 * 1000
const MAX_ATTEMPTS = 5
const attempts = new Map<string, { count: number, resetAt: number }>()

const getClientKey = (event: H3Event) => {
    return getRequestIP(event, { xForwardedFor: true }) || 'unknown'
}

const assertNotRateLimited = (key: string) => {
    const now = Date.now()
    const record = attempts.get(key)

    if (!record || record.resetAt <= now) {
        attempts.set(key, { count: 0, resetAt: now + WINDOW_MS })
        return
    }

    if (record.count >= MAX_ATTEMPTS) {
        throw createError({
            statusCode: 429,
            statusMessage: 'Too many login attempts. Try again in a minute.',
        })
    }
}

const registerFailedAttempt = (key: string) => {
    const now = Date.now()
    const record = attempts.get(key)

    if (!record || record.resetAt <= now) {
        attempts.set(key, { count: 1, resetAt: now + WINDOW_MS })
        return
    }

    record.count += 1
}

const clearAttempts = (key: string) => {
    attempts.delete(key)
}

const getMasterPassword = () => {
    const config = useRuntimeConfig()
    const password = config.masterPassword

    if (typeof password !== 'string' || password.length < 16) {
        throw createError({
            statusCode: 500,
            statusMessage: 'MASTER_PASSWORD must be configured and at least 16 characters long',
        })
    }

    return password
}

const constantTimeEqual = (candidate: unknown, expected: string) => {
    if (typeof candidate !== 'string') return false

    const candidateBuffer = Buffer.from(candidate)
    const expectedBuffer = Buffer.from(expected)

    if (candidateBuffer.length !== expectedBuffer.length) return false
    return crypto.timingSafeEqual(candidateBuffer, expectedBuffer)
}

export default defineEventHandler(async (event) => {
    const clientKey = getClientKey(event)
    assertNotRateLimited(clientKey)

    const body = await readBody(event)
    const password = body?.password
    const masterPassword = getMasterPassword()

    if (constantTimeEqual(password, masterPassword)) {
        clearAttempts(clientKey)
        const token = signToken({ admin: true })
        return { token }
    }

    registerFailedAttempt(clientKey)
    throw createError({
        statusCode: 401,
        statusMessage: 'Invalid master password'
    })
})
