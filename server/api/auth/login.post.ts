import crypto from 'node:crypto'
import type { H3Event } from 'h3'
import { useServerExchange } from '~/server/exchanges'
import { signToken } from '~/server/utils/jwt'

const WINDOW_MS = 60 * 1000
const MAX_ATTEMPTS = 5
const attempts = new Map<string, { count: number, resetAt: number }>()

const MAX_TRACKED_KEYS = 200

const getClientKey = (event: H3Event) => {
    // Do not trust spoofable X-Forwarded-For on a direct local server
    return getRequestIP(event, { xForwardedFor: false }) || 'unknown'
}

const pruneExpiredAttempts = (now: number) => {
    if (attempts.size <= MAX_TRACKED_KEYS) return
    for (const [k, rec] of attempts.entries()) {
        if (rec.resetAt <= now) attempts.delete(k)
    }
    // Hard cap against memory growth under IP-spray flood
    while (attempts.size > MAX_TRACKED_KEYS) {
        const oldestKey = attempts.keys().next().value
        if (oldestKey === undefined) break
        attempts.delete(oldestKey)
    }
}

const assertNotRateLimited = (key: string) => {
    const now = Date.now()
    pruneExpiredAttempts(now)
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
    if (typeof candidate !== 'string' || candidate.length > 512) return false

    // Hash to fixed 32-byte digests so comparison never leaks password length
    const candidateHash = crypto.createHash('sha256').update(candidate).digest()
    const expectedHash = crypto.createHash('sha256').update(expected).digest()

    return crypto.timingSafeEqual(candidateHash, expectedHash)
}

export default defineEventHandler(async (event) => {
    const clientKey = getClientKey(event)
    assertNotRateLimited(clientKey)

    const body = await readBody(event)
    assertNotRateLimited(clientKey)
    const password = body?.password
    const masterPassword = getMasterPassword()

    if (constantTimeEqual(password, masterPassword)) {
        clearAttempts(clientKey)
        const token = signToken({ admin: true, scope: useServerExchange().storageId })
        return { token }
    }

    registerFailedAttempt(clientKey)
    throw createError({
        statusCode: 401,
        statusMessage: 'Invalid master password'
    })
})
