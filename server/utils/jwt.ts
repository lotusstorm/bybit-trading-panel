import jwt from 'jsonwebtoken'
import type { H3Event } from 'h3'

type TokenPayload = Record<string, unknown>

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

export const signToken = (payload: TokenPayload) => {
    return jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' })
}

export const verifyToken = (token: string) => {
    try {
        return jwt.verify(token, getJwtSecret())
    } catch {
        return null
    }
}

export const checkAuth = (event: H3Event) => {
    const authHeader = getHeader(event, 'Authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const token = authHeader.split(' ')[1] as string;
    const decoded = verifyToken(token)

    if (!decoded) {
        throw createError({ statusCode: 401, statusMessage: 'Invalid token' })
    }

    return decoded
}
