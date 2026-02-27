import { signToken } from '~/server/utils/jwt'

export default defineEventHandler(async (event) => {
    const body = await readBody(event)
    const { password } = body
    const config = useRuntimeConfig()

    if (password === config.masterPassword) {
        const token = signToken({ admin: true })
        return { token }
    }

    throw createError({
        statusCode: 401,
        statusMessage: 'Invalid master password'
    })
})
