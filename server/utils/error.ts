const hasNumberStatusCode = (error: unknown): error is { statusCode: number } => (
    typeof error === 'object'
    && error !== null
    && 'statusCode' in error
    && typeof error.statusCode === 'number'
);

const hasStringStatusMessage = (error: unknown): error is { statusMessage: string } => (
    typeof error === 'object'
    && error !== null
    && 'statusMessage' in error
    && typeof error.statusMessage === 'string'
);

export function getErrorStatusCode(error: unknown, fallback = 500) {
    return hasNumberStatusCode(error) ? error.statusCode : fallback;
}

export function getErrorMessage(error: unknown, fallback: string) {
    if (hasStringStatusMessage(error) && error.statusMessage) {
        return error.statusMessage;
    }

    if (error instanceof Error && error.message) {
        return error.message;
    }

    return fallback;
}
