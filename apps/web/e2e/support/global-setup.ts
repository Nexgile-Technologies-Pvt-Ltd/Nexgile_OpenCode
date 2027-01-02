/**
 * Runs once before the web suite (WEB-11 step 1). Playwright's `webServer` has started (or reused)
 * `bun run cloud:dev` and seen the web app answer; this waits up to 120 s for platform-api's
 * `GET /healthz`, then runs `bun run cloud:status` and fails with its table when a service is
 * unhealthy, and waits for the seeds, so tests start only on a whole stack.
 *
 * Then each seeded person (`infra/dev/seed/users.json`) accepts the current legal documents (OPS-14)
 * in a session it signs out again, so tests that sign them in through the provider's page land on
 * the app rather than on the acceptance screen; `legal.e2e.ts` shows that screen to people of its
 * own, and the sign-in helpers accept for anyone else the run signs in (people.ts).
 *
 * Against staging (`E2E_STORAGE_STATE_DIR`, OPS-03) there is no local stack: it only waits for the
 * web app.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { everyPart } from './admin.ts'
import { COWORK_PARTS_ON, noteParts } from './parts.ts'
import { signedInRequestContext } from './people.ts'
import { stack } from './stack.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const REPO_ROOT = join(here, '..', '..', '..', '..')

async function waitFor(url: string, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let last = 'no answer'
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (r.status === 200) return
      last = `status ${r.status}`
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise(r => setTimeout(r, 1000))
  }
  throw new Error(`${what} (${url}) did not answer 200 within ${timeoutMs / 1000} s: ${last}`)
}

/** The seeds the stack runs on every start (OPS-01's `infra/.data/seeded.json`). */
function seedsDone(): boolean {
  const marker = join(REPO_ROOT, 'infra', '.data', 'seeded.json')
  if (!existsSync(marker)) return false
  try {
    return 'orgs-and-members' in (JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>)
  } catch {
    return false
  }
}

/** OPS-14: each seeded person accepts the current legal documents (see the file comment), then signs out. */
async function seededPeopleAccept(): Promise<void> {
  const people = JSON.parse(readFileSync(join(REPO_ROOT, 'infra', 'dev', 'seed', 'users.json'), 'utf8')) as Array<{ email: string }>
  for (const { email } of people) {
    // waitForSignedIn accepts when GET /api/v1/me answers 403 legal_not_accepted
    const { request } = await signedInRequestContext(email)
    try {
      const me = (await (await request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
      await request.post(`${stack.web}/api/v1/auth/sign-out`, { headers: { origin: new URL(stack.web).origin, 'x-csrf-token': me.csrfToken }, failOnStatusCode: false })
    } finally {
      await request.dispose()
    }
  }
}

export default async function globalSetup(): Promise<void> {
  if (process.env.E2E_STORAGE_STATE_DIR) {
    await waitFor(`${stack.web}/`, 120_000, 'the web app')
    return
  }
  await waitFor(`${stack.api}/healthz`, 120_000, 'platform-api')
  const deadline = Date.now() + 120_000
  while (!seedsDone() && Date.now() < deadline) await new Promise(r => setTimeout(r, 1000))
  if (!seedsDone()) throw new Error('The local stack has not seeded its people and organisations (infra/.data/seeded.json): see bun run cloud:status and infra/.data/logs/')
  // A development server that has just started compiles whole areas of the app at once and answers nobody for some seconds
  // meanwhile, so a service counts as not healthy only when it stays so.
  const cloudStatus = () => spawnSync('bun', ['run', 'cloud:status'], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60_000 })
  const settled = Date.now() + 60_000
  let status = cloudStatus()
  while (status.status !== 0 && Date.now() < settled) {
    await new Promise(r => setTimeout(r, 2000))
    status = cloudStatus()
  }
  if (status.status !== 0) {
    throw new Error(`bun run cloud:status says a service of the local stack is not healthy:\n${status.stdout}${status.stderr}`)
  }
  await seededPeopleAccept()
  if (COWORK_PARTS_ON) noteParts(await everyPart('on'))
}
