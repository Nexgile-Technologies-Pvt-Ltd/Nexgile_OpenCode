/**
 * The first program of `docker compose up` (../compose.yaml): makes every key and password of this trial, once. Nothing secret stands in
 * the repository, and two machines never have the same ones. Each folder is a volume, and only those who need it have it:
 *
 * - `/keys/database`: the logins of PostgreSQL. The Runtime does not get them, because its own login may not make tables.
 * - `/keys/runtime`: what the settings of the Runtime (runtime.yaml) name.
 * - `/keys/company`: the key with which the company signs its releases. The Runtime has the public half only.
 */
import { randomBytes } from 'node:crypto'
import { chownSync, existsSync, writeFileSync } from 'node:fs'
import { generateKeys } from '@nexgile/agent-spec/release'
import { DEV_LEDGERLY } from '../../dev/fake-business.ts'

/** The user of the image. PostgreSQL has another one and reads its folder too, so the files of that folder are open inside the volume. */
const USER = 10001
const word = () => randomBytes(24).toString('hex')

function put(file: string, text: string): void {
  writeFileSync(file, text, { mode: file.startsWith('/keys/database/') ? 0o444 : 0o400 })
  chownSync(file, USER, USER)
}

// the last file: when somebody stopped the first start in its middle, the next one begins again
const DONE = '/keys/database/done'
if (existsSync(DONE)) {
  console.log('The keys and passwords are there from an earlier start.')
} else {
  const [owner, program] = [word(), word()]
  const address = (name: string, password: string) => `postgres://${name}:${password}@database:5432/nexgile_agents`
  put('/keys/database/postgres-password', word())
  put('/keys/database/owner-password', owner)
  put('/keys/database/program-password', program)
  put('/keys/database/owner-url', address('agents_owner', owner))
  put('/keys/runtime/database-url', address('agents_program', program))
  put('/keys/runtime/encryption-key', randomBytes(32).toString('base64'))
  put('/keys/runtime/sign-in-secret', word())
  // the made-up finance system knows this key only
  put('/keys/runtime/ledgerly-key', DEV_LEDGERLY.apiKeys.clerk)
  const release = await generateKeys()
  put('/keys/company/release.key', release.private_key)
  put('/keys/runtime/release.pub', release.public_key)
  put(DONE, '')
  console.log('Made the keys and passwords of this trial.')
}
