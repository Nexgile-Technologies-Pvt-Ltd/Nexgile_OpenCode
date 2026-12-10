/**
 * LocalStack's KMS for the `aws-kms` provider's tests (PLT-20): `TEST_LOCALSTACK_URL` when it is set, otherwise a
 * LocalStack container this helper starts with Docker (pinned by digest) and stops at the end of the file.
 *
 *   docker run -d --rm -p 127.0.0.1:4566:4566 -e SERVICES=kms localstack/localstack:4.9@sha256:5937…1697
 *   TEST_LOCALSTACK_URL=http://127.0.0.1:4566 TEST_DATABASE_URL=… bun run test:platform aws-kms
 *
 * Under CI (`CI` set) a LocalStack that cannot be reached or started fails the file; on a developer machine without
 * Docker the file skips with the reason printed. LocalStack accepts any access key: the tests use `test`/`test`.
 */
import { createHash } from 'node:crypto'

export const LOCALSTACK_IMAGE = 'localstack/localstack:4.9@sha256:59373b4a27dba3ec15c4db0b7455f0cb68c8a42300e2cbbe362b440f9a131697'

export interface LocalStack {
  /** http://127.0.0.1:<port> */
  url: string
  /** Stops the container when this helper started it. */
  stop(): Promise<void>
}

export type LocalStackResult = { ok: true; localstack: LocalStack } | { ok: false; reason: string }

async function kmsAvailable(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const res = await fetch(`${url}/_localstack/health`, { signal: AbortSignal.timeout(2000) })
      if (res.ok) {
        const body = (await res.json()) as { services?: Record<string, string> }
        const kms = body.services?.kms
        if (kms === 'available' || kms === 'running') return true
      }
    } catch {
      // not up yet
    }
    if (Date.now() >= deadline) return false
    await Bun.sleep(500)
  }
}

async function run(cmd: string[]): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(cmd, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  return { code: await p.exited, out: `${out}${err}`.trim() }
}

/** LocalStack with KMS, from TEST_LOCALSTACK_URL or a container started here. */
export async function startLocalStack(): Promise<LocalStackResult> {
  const given = (process.env.TEST_LOCALSTACK_URL ?? '').replace(/\/+$/, '')
  if (given) {
    if (await kmsAvailable(given, 30_000)) return { ok: true, localstack: { url: given, stop: async () => {} } }
    return { ok: false, reason: `TEST_LOCALSTACK_URL (${given}) does not answer with KMS available` }
  }
  const docker = Bun.which('docker')
  if (!docker) return { ok: false, reason: 'TEST_LOCALSTACK_URL is not set and docker is not installed' }
  const name = `nexgile-localstack-kms-${process.pid}-${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 8)}`
  const started = await run([docker, 'run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::4566', '-e', 'SERVICES=kms', '-e', 'EAGER_SERVICE_LOADING=1', LOCALSTACK_IMAGE])
  if (started.code !== 0) return { ok: false, reason: `docker run ${LOCALSTACK_IMAGE} failed: ${started.out.split('\n').at(-1)}` }
  const stop = async () => {
    await run([docker, 'stop', '-t', '2', name])
  }
  const port = await run([docker, 'port', name, '4566/tcp'])
  const match = /:(\d+)\s*$/m.exec(port.out)
  if (port.code !== 0 || !match) {
    await stop()
    return { ok: false, reason: `docker port ${name} answered ${port.out}` }
  }
  const url = `http://127.0.0.1:${match[1]}`
  if (!(await kmsAvailable(url, 120_000))) {
    await stop()
    return { ok: false, reason: `LocalStack at ${url} did not report KMS available within 120 s` }
  }
  return { ok: true, localstack: { url, stop } }
}

/** The reason to skip a file, or null; under CI a missing LocalStack throws instead, so the job fails. */
export function localStackSkipReason(result: LocalStackResult): string | null {
  if (result.ok) return null
  if (process.env.CI) throw new Error(`LocalStack KMS is needed under CI: ${result.reason}`)
  console.info(`skipped: ${result.reason}`)
  return result.reason
}
