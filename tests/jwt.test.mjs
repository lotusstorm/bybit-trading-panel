import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import { signHs256Token, verifyHs256Token } from '../server/utils/jwt.ts'
import { getErrorStatusCode, getStatusMessage } from '../utils/httpErrors.ts'

const SECRET = 'a-very-strong-test-secret-key-at-least-32-chars'

describe('native HS256 JWT helpers', () => {
  test('signs and verifies a valid token before expiration', () => {
    const token = signHs256Token({ admin: true }, SECRET, 3600, 1_700_000_000)
    const decoded = verifyHs256Token(token, SECRET, 1_700_000_100)

    assert.ok(decoded)
    assert.equal(decoded.admin, true)
    assert.equal(decoded.iat, 1_700_000_000)
    assert.equal(decoded.exp, 1_700_003_600)
  })

  test('rejects expired tokens, wrong secret, and tampered payloads', () => {
    const token = signHs256Token({ admin: true }, SECRET, 60, 1_000)

    // Expired
    assert.equal(verifyHs256Token(token, SECRET, 1_060), null)
    // Wrong secret
    assert.equal(verifyHs256Token(token, `${SECRET}-other`, 1_010), null)

    // Tampered payload
    const [h, , s] = token.split('.')
    const forgedPayload = Buffer.from(JSON.stringify({ admin: true, exp: 9_999_999 })).toString('base64url')
    assert.equal(verifyHs256Token(`${h}.${forgedPayload}.${s}`, SECRET, 1_010), null)
  })

  test('rejects alg=none downgrade and malformed tokens', () => {
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
    const payload = Buffer.from(JSON.stringify({ admin: true, exp: 9_999_999 })).toString('base64url')

    assert.equal(verifyHs256Token(`${noneHeader}.${payload}.`, SECRET, 1_000), null)
    assert.equal(verifyHs256Token(`${noneHeader}.${payload}.abc`, SECRET, 1_000), null)
    assert.equal(verifyHs256Token('not-a-jwt', SECRET, 1_000), null)
    assert.equal(verifyHs256Token('', SECRET, 1_000), null)
    assert.equal(verifyHs256Token('a'.repeat(3000), SECRET, 1_000), null)
  })

  test('getStatusMessage prefers structured server statusMessage over generic FetchError message', () => {
    const fetchErr = Object.assign(new Error('[POST] "/api/auth/login": 401 Unauthorized'), {
      statusCode: 401,
      data: { statusMessage: 'Invalid master password' },
    })
    assert.equal(getStatusMessage(fetchErr, 'Fallback'), 'Invalid master password')
    assert.equal(getStatusMessage(new Error('Network offline'), 'Fallback'), 'Network offline')

    assert.equal(getErrorStatusCode({ statusCode: 400 }), 400)
    assert.equal(getErrorStatusCode({ data: { statusCode: 409 } }), 409)
    assert.equal(getErrorStatusCode({ status: 0 }), 500)
    assert.equal(getErrorStatusCode({ statusCode: 999 }), 500)
    assert.equal(getErrorStatusCode(new Error('plain'), 503), 503)
  })
})
