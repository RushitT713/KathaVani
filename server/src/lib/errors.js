// API errors serialise to { error: { code, message, hint } }.
export class AppError extends Error {
  constructor(status, code, message, hint) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.hint = hint
  }
}

export const notFound = (what, hint) => new AppError(404, 'not_found', `${what} not found`, hint)
export const badRequest = (message, hint) => new AppError(400, 'bad_request', message, hint)

export function toErrorBody(err) {
  if (err instanceof AppError) {
    return { status: err.status, body: { error: { code: err.code, message: err.message, hint: err.hint, ...(err.details ? { details: err.details } : {}) } } }
  }
  if (err?.name === 'ZodError') {
    return {
      status: 400,
      body: { error: { code: 'validation_failed', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), hint: 'Check the request fields.' } },
    }
  }
  if (err?.name === 'MulterError') {
    return { status: 400, body: { error: { code: 'upload_rejected', message: err.message, hint: 'Upload at most 20 JPG/PNG pages, 15 MB each.' } } }
  }
  if (err?.name === 'CastError') {
    return { status: 400, body: { error: { code: 'bad_id', message: 'Invalid id', hint: 'Check the id in the URL.' } } }
  }
  return { status: 500, body: { error: { code: 'internal', message: err?.message ?? 'Unexpected error', hint: 'See the server log.' } } }
}
