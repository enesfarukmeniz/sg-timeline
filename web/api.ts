export class ApiError extends Error {
    readonly status: number;

    constructor(status: number, url: string) {
        super(`${url}: HTTP ${status}`);
        this.status = status;
    }
}

export async function fetchJson<T>(url: string): Promise<T> {
    const response = await fetch(url, {headers: {Accept: 'application/json'}});
    if (!response.ok) {
        throw new ApiError(response.status, url);
    }
    return (await response.json()) as T;
}

export async function sendJson(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<void> {
    const response = await fetch(url, {
        method,
        headers: body === undefined ? {} : {'Content-Type': 'application/json'},
        body: body === undefined ? null : JSON.stringify(body),
    });
    if (!response.ok) {
        throw new ApiError(response.status, url);
    }
}
