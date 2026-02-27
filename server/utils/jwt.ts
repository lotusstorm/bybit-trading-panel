import jwt from 'jsonwebtoken'
import { H3Event } from 'h3'

export const signToken = (payload: any) => {
    const config = useRuntimeConfig()
    return jwt.sign(payload, config.jwtSecret, { expiresIn: '7d' })
}

export const verifyToken = (token: string) => {
    const config = useRuntimeConfig()
    try {
        return jwt.verify(token, config.jwtSecret)
    } catch (e) {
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
