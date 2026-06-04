import { checkAuth } from '~/server/utils/jwt';
import { getAIStatus } from '~/server/utils/aiClient';
import { getErrorMessage } from '~/server/utils/error';

export default defineEventHandler((event) => {
    checkAuth(event);

    try {
        return {
            success: true,
            ...getAIStatus(),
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
