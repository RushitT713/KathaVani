// Shared provider plumbing: typed errors, retry-hint parsing, throttle, retry with backoff.

export const ERROR_CODES = ['auth', 'bad_request', 'rate_limited', 'quota_exhausted', 'server', 'network', 'invalid_output']

export class ProviderError extends Error {
  constructor(provider, code, message, { status, retryAfterMs, hint, details } = {}) {
    super(`${provider}: ${message}`)
    this.name = 'ProviderError'
    this.provider = provider
    this.code = code
    this.status = status
    this.retryAfterMs = retryAfterMs
    this.details = details
    this.hint = hint ?? defaultHint(code)
    // Job-level retry: quota exhaustion is retried later (after reset), auth/bad_request never.
    this.retryable = !['auth', 'bad_request'].includes(code)
  }
}

function defaultHint(code) {
  return {
    auth: 'Check the API key/token in server/.env.',
    bad_request: 'The provider rejected the request; see the message. Use Copy prompt + Upload as a fallback.',
    rate_limited: 'Rate limited; the job will retry automatically.',
    quota_exhausted: 'Daily free quota used up. The job resumes after the reset, or use Copy prompt + Upload.',
    server: 'Provider error; the job will retry automatically.',
    network: 'Network error; check your connection.',
    invalid_output: 'The model returned invalid output; retry or edit manually.',
  }[code]
}

/** Retry-After header: delta-seconds or HTTP date → ms. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return undefined
  const secs = Number(value)
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000)
  const at = Date.parse(value)
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined
}

/** Google RPC RetryInfo: error.details[].retryDelay like "17s" or "1.250s" → ms. Accepts an object or a JSON string. */
export function parseGoogleRetryDelay(body) {
  let obj = body
  if (typeof body === 'string') {
    const start = body.indexOf('{')
    if (start === -1) return undefined
    try {
      obj = JSON.parse(body.slice(start))
    } catch {
      const m = body.match(/"retryDelay"\s*:\s*"([\d.]+)s"/)
      return m ? Math.round(Number(m[1]) * 1000) : undefined
    }
  }
  const details = obj?.error?.details ?? obj?.details ?? []
  for (const d of details) {
    const m = typeof d?.retryDelay === 'string' && d.retryDelay.match(/^([\d.]+)s$/)
    if (m) return Math.round(Number(m[1]) * 1000)
  }
  return undefined
}

export function codeForStatus(status) {
  if (status === 401 || status === 403) return 'auth'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server'
  if (status >= 400) return 'bad_request'
  return 'server'
}

export const msUntilNextUtcMidnight = (now = new Date()) =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime() + 60_000

const PT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })

/** Seconds elapsed since 00:00 America/Los_Angeles (Gemini daily quotas reset then; 13:30 IST in winter). */
function pacificSecondsOfDay(now) {
  const p = Object.fromEntries(PT.formatToParts(now).map((x) => [x.type, Number(x.value)]))
  return p.hour * 3600 + p.minute * 60 + p.second
}

/** The most recent 00:00 Pacific, as a Date. */
export const lastPacificMidnight = (now = new Date()) => new Date(now.getTime() - pacificSecondsOfDay(now) * 1000 - now.getMilliseconds())

/** ms until the next 00:00 Pacific, plus a 2-minute margin. */
export const msUntilNextPacificMidnight = (now = new Date()) => (86_400 - pacificSecondsOfDay(now)) * 1000 - now.getMilliseconds() + 120_000

/** Serialises calls so they are at least 60000/rpm ms apart. */
export function createThrottle(rpm) {
  const gap = Math.ceil(60_000 / Math.max(1, rpm))
  let next = 0
  return async function throttle() {
    const now = Date.now()
    const at = Math.max(now, next)
    next = at + gap
    if (at > now) await new Promise((r) => setTimeout(r, at - now))
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Run fn with exponential backoff on rate_limited/server/network errors, honouring retryAfterMs.
 * Waits longer than maxInlineWaitMs are not slept inline: the error is rethrown so the job queue reschedules.
 */
export async function withRetry(fn, { retries = 4, baseMs = 2000, maxInlineWaitMs = 90_000, onRetry, sleepFn = sleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt)
    } catch (err) {
      const retriable = err instanceof ProviderError && ['rate_limited', 'server', 'network'].includes(err.code)
      if (!retriable || attempt >= retries) throw err
      const backoff = baseMs * 2 ** attempt + Math.floor(Math.random() * 250)
      const wait = err.retryAfterMs != null ? Math.max(err.retryAfterMs, 500) : backoff
      if (wait > maxInlineWaitMs) throw err
      onRetry?.(err, attempt + 1, wait)
      await sleepFn(wait)
    }
  }
}
