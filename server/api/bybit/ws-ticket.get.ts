import { checkAuth, signToken } from '~/server/utils/jwt'

export default defineEventHandler(async (event) => {
    // 1. Ensure the user is actually logged in/authenticated via JWT
    checkAuth(event)

    // 2. Issue a short-lived one-time ticket for WS connection
    const ticket = signToken({ type: 'ws-access' }) // Could add more constraints here

    return { ticket }
})
