type ErrorData = {
    status?: number
    statusCode?: number
    statusMessage?: string
    message?: string
}

type HttpErrorLike = ErrorData & {
    data?: ErrorData
    response?: ErrorData & { _data?: ErrorData }
}

const isObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null
}

const numberFrom = (value: unknown) => {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

const stringFrom = (value: unknown) => {
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

const getHttpStatusCode = (error: unknown) => {
    if (!isObject(error)) return undefined

    const candidate = error as HttpErrorLike
    return numberFrom(candidate.statusCode)
        ?? numberFrom(candidate.status)
        ?? numberFrom(candidate.response?.statusCode)
        ?? numberFrom(candidate.response?.status)
        ?? numberFrom(candidate.response?._data?.statusCode)
        ?? numberFrom(candidate.data?.statusCode)
}

export const getErrorStatusCode = (error: unknown, fallback = 500) => {
    const code = getHttpStatusCode(error)
    return code !== undefined && code >= 100 && code <= 599 ? code : fallback
}

export const isHttpStatusCode = (error: unknown, statusCode: number) => {
    return getHttpStatusCode(error) === statusCode
}

export const getStatusMessage = (error: unknown, fallback: string) => {
    if (isObject(error)) {
        const candidate = error as HttpErrorLike
        const structured = stringFrom(candidate.data?.statusMessage)
            ?? stringFrom(candidate.data?.message)
            ?? stringFrom(candidate.response?._data?.statusMessage)
            ?? stringFrom(candidate.response?._data?.message)
            ?? stringFrom(candidate.statusMessage)
            ?? stringFrom(candidate.response?.statusMessage)
        if (structured) return structured
    }

    if (error instanceof Error && error.message) return error.message
    if (isObject(error)) {
        const candidate = error as HttpErrorLike
        return stringFrom(candidate.message) ?? fallback
    }
    return fallback
}
