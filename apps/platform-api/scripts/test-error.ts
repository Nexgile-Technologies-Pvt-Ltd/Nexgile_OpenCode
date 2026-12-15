/**
 * OPS-04 step 7: send one test exception to the error tracker, so the redaction can be checked in the real tracker.
 * It goes through the same reporter and `beforeSend` as a failed request (src/observability/error-reporter.ts), with a
 * fake request that carries a `Cookie`, an `Authorization` header, a JSON body, a query string and an email address in
 * the message: the event that arrives must show none of them, and the user as `{ id }` only.
 *
 * Staging and production run it in a platform-api pod, with the service's own SENTRY_DSN (owner-only, #580), from its
 * WORKDIR apps/platform-api:
 *
 *   kubectl exec --namespace nexgile-platform-api deployment/platform-api --container platform-api -- bun scripts/test-error.ts
 *
 * Locally, point SENTRY_DSN at any tracker, for example the fake one of the tests. It prints the event id and the
 * tracker's address (never the DSN's key) and exits 0 once the tracker accepted the event within 30 s, 1 when it did
 * not, 2 when SENTRY_DSN is unset or unusable.
 */
import { createErrorReporter, parseDsn } from '../src/observability/error-reporter.ts'

const j = (...parts: string[]) => parts.join('')

export async function sendTestError(env: Record<string, string | undefined>, print: (line: string) => void, fetchImpl?: typeof fetch): Promise<number> {
  if (!env.SENTRY_DSN?.trim()) {
    print('SENTRY_DSN is not set: nothing to send to')
    return 2
  }
  const problems: string[] = []
  const { reporter, problem } = createErrorReporter({
    serviceName: env.OTEL_SERVICE_NAME?.trim() || 'nexgile-platform-api',
    version: env.NEXGILE_VERSION?.trim() || 'dev',
    env: env.NEXGILE_ENV?.trim() || 'development',
    errorEnv: env,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
    onProblem: (reason, detail) => problems.push(detail ? `${reason} (${detail})` : reason),
  })
  if (problem) {
    print(problem)
    return 2
  }
  // Built at run time, so the repository holds no address or token
  const email = j('ops04.test-error', '@', 'example.org')
  const token = j('gh', 'p_', 'TestErrorRedaction'.repeat(2))
  const error = new Error(`OPS-04 test error: could not notify ${email}`)
  const eventId = reporter.capture(error, {
    request: {
      method: 'POST',
      url: `https://platform.invalid/api/v1/ops04/test-error?token=${token}&email=${encodeURIComponent(email)}`,
      headers: {
        cookie: 'nexgile_session=test-error-cookie-value',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.7',
      },
      data: { password: 'test-error-body-value', email },
    },
    userId: 'ops04-test-error-user',
    route: 'ops04.test_error',
    tags: { test_error: 'true' },
  })
  if (!eventId) {
    print(`the event was not queued: ${problems.join(', ') || 'unknown'}`)
    return 1
  }
  const sent = await reporter.flush(30_000)
  const dsn = parseDsn(env.SENTRY_DSN)
  const where = 'envelopeUrl' in dsn ? new URL(dsn.envelopeUrl).host : 'the tracker'
  if (!sent || problems.length > 0) {
    print(`event ${eventId} was not accepted by ${where}: ${problems.join(', ') || 'timed out'}`)
    return 1
  }
  print(`event ${eventId} sent to ${where}; check it shows no cookie, authorization, body, query string or email, and the user as { id } only`)
  return 0
}

if (import.meta.main) process.exit(await sendTestError(process.env, (line) => console.log(line)))
