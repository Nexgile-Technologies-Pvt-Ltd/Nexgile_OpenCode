#!/usr/bin/env bun
/**
 * Prints an installation token of the running fake GitHub (OPS-01 step 5), the way an App backend
 * gets one: an App JWT signed with `infra/.data/fake-github/app-key.pem`, then
 * `POST /app/installations/:id/access_tokens`. For the manual checks (clone through the fake, `gh`
 * against it); the token is the fake's (`ghs_fake_…`), valid for 60 minutes, and reaches only the
 * fake.
 *
 * Usage: bun infra/dev/fake-github/token.ts [--installation 1001] [--repo owner/name] [--port 4110] [--data-dir infra/.data]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { refuseOutsideDevelopment } from '../guard.ts'
import { loadFixtures } from './fixtures.ts'
import { signAppJwt } from './keys.ts'

refuseOutsideDevelopment('fake-github token')
const args = process.argv.slice(2)
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const root = resolve(import.meta.dir, '..', '..', '..')
const port = Number(flag('port') ?? process.env.NEXGILE_DEV_GITHUB_PORT ?? 4110)
const keyFile = join(resolve(flag('data-dir') ?? join(root, 'infra', '.data')), 'fake-github', 'app-key.pem')
const installation = Number(flag('installation') ?? 1001)
const repo = flag('repo')

if (!existsSync(keyFile)) {
  console.error(`No fake App key at ${keyFile}: start the stack first (bun run cloud:dev).`)
  process.exit(1)
}
const jwt = signAppJwt(readFileSync(keyFile, 'utf8'), { iss: loadFixtures().app.clientId })
const res = await fetch(`http://127.0.0.1:${port}/app/installations/${installation}/access_tokens`, {
  method: 'POST',
  headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' },
  body: JSON.stringify(repo ? { repositories: [repo.split('/').at(-1)] } : {}),
}).catch(() => null)
if (!res) {
  console.error(`The fake GitHub does not answer on http://127.0.0.1:${port}: start the stack first (bun run cloud:dev).`)
  process.exit(1)
}
const body = (await res.json().catch(() => ({}))) as { token?: string; message?: string }
if (!res.ok || !body.token) {
  console.error(`The fake GitHub refused: ${res.status} ${body.message ?? ''}`.trim())
  process.exit(1)
}
console.log(body.token)
