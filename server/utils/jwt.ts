import crypto from 'node:crypto'
import type { H3Event } from 'h3'
import { useServerExchange } from '~/server/exchanges'

type TokenPayload = Record<string, unknown>

const DEFAULT_TOKEN_TTL_SEC = 12 * 60 * 60 // 12h
const JWT_HEADER_B64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')

const getJwtSecret = () => {
  const config = useRuntimeConfig()
  const secret = config.jwtSecret

  if (typeof secret !== 'string' || secret.length < 32) {
    throw createError({
      statusCode: 500,
      statusMessage: 'JWT_SECRET must be configured and at least 32 characters long',
    })
  }

  return secret
}

const computeHs256Signature = (signingInput: string, secret: string): Buffer => {
  return crypto.createHmac('sha256', secret).update(signingInput).digest()
}

export const signHs256Token = (
  payload: TokenPayload,
  secret: string,
  ttlSec = DEFAULT_TOKEN_TTL_SEC,
  nowSec = Math.floor(Date.now() / 1000)
): string => {
  const body = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSec,
  }
  const payloadB64 = Buffer.from(JSON.stringify(body)).toString('base64url')
  const signingInput = `${JWT_HEADER_B64}.${payloadB64}`
  const sigB64 = computeHs256Signature(signingInput, secret).toString('base64url')
  return `${signingInput}.${sigB64}`
}

export const verifyHs256Token = (
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): TokenPayload | null => {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null

  const [headerB64, payloadB64, sigB64] = parts
  if (!headerB64 || !payloadB64 || !sigB64) return null

  try {
    // Verify HMAC signature BEFORE parsing any untrusted JSON (Verify-Then-Parse)
    const expectedSig = computeHs256Signature(`${headerB64}.${payloadB64}`, secret)
    const actualSig = Buffer.from(sigB64, 'base64url')
    if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
      return null
    }

    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: unknown; typ?: unknown }
    if (header?.alg !== 'HS256' || (header.typ !== undefined && header.typ !== 'JWT')) {
      return null
    }

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as TokenPayload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
      return null
    }

    return payload
  } catch {
    return null
  }
}

export const signToken = (payload: TokenPayload) => {
  return signHs256Token(payload, getJwtSecret(), DEFAULT_TOKEN_TTL_SEC)
}

const verifyToken = (token: string) => {
  return verifyHs256Token(token, getJwtSecret())
}

export const checkAuth = (event: H3Event) => {
  const authHeader = getHeader(event, 'Authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const token = authHeader.slice('Bearer '.length).trim()
  const decoded = verifyToken(token)

  if (!decoded || decoded.scope !== useServerExchange().storageId) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid token' })
  }

  return decoded
}
