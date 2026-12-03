export type HttpStatus = 400 | 404 | 429 | 502;

/** Error carrying an HTTP status, mapped by the error middleware. */
export class HttpError extends Error {
  public readonly status: HttpStatus;

  constructor(status: HttpStatus, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export const badRequest = (message: string): HttpError => new HttpError(400, message);
export const notFound = (message: string): HttpError => new HttpError(404, message);
export const rateLimited = (message: string): HttpError => new HttpError(429, message);
export const upstream = (message: string): HttpError => new HttpError(502, message);