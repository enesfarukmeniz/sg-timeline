// Thrown by route handlers; the app's error handler turns it into a JSON response.
export class HttpError extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

export const notFound = () => new HttpError(404, 'not found');
