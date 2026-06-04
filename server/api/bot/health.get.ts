import { checkAuth } from '~/server/utils/jwt';
import { checkAIConnection } from '~/server/utils/aiClient';
import { getErrorMessage } from '~/server/utils/error';

export default defineEventHandler(async (event) => {
    checkAuth(event);

    try {
        return {
            success: true,
            ...await checkAIConnection(),
        };
    } catch (error) {
        return {
            success: false,
            provider: 'unknown',
            model: 'not configured',
            host: '',
            ready: false,
            reason: getErrorMessage(error, 'AI advisor is not configured'),
        };
    }
});
