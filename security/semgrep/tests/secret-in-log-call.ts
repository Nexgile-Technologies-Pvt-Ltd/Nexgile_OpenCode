declare const log: { info(msg: string, fields?: object): void; warn(msg: string, fields?: object): void }
declare const ctx: { log: typeof log }
declare const token: string
declare const accessToken: string
declare const clientSecret: string
declare const password: string
declare const apiKey: string
declare const session: { token: string; id: string }

// ruleid: secret-in-log-call
log.info('Signed in', { token })

// ruleid: secret-in-log-call
ctx.log.warn('Refresh failed', { event: 'refresh_failed', accessToken })

// ruleid: secret-in-log-call
log.info('Client', { client: clientSecret })

// ruleid: secret-in-log-call
console.log('debug', password)

// ruleid: secret-in-log-call
log.warn('Provider key', { key: apiKey })

// ruleid: secret-in-log-call
log.info('Session', { value: session.token })

// ruleid: secret-in-log-call
log.info('Session', { api_key: 'redacted' })

// ok: secret-in-log-call
log.info('Signed in', { event: 'sign_in', session_id: session.id })

// ok: secret-in-log-call
log.warn('Token refused', { event: 'token_refused', reason: 'expired', token_present: Boolean(token) })

// ok: secret-in-log-call
log.info('Usage', { tokens_used: 120, token_type: 'Bearer' })
