/**
 * The first program of `docker compose up` (../compose.yaml): makes every key and password of this trial, once. Nothing secret stands in
 * the repository, and two machines never have the same ones. Each folder is a volume, and only those who need it have it:
 *
 * - `/keys/database`: the logins of PostgreSQL. The Runtime does not get them, because its own login may not make tables.
 * - `/keys/runtime`: what the settings of the Runtime (runtime.yaml) name.
 * - `/keys/company`: the key with which the company signs its releases. The Runtime has the public half only.
 * - `/keys/boxes`, with ../compose.boxes.yaml only: the settings of the service that makes sealed boxes, and the key that the Runtime sends it.
 * - `/keys/office`, with ../compose.office.yaml only: the same for the service that opens files of old Office programs.
 */
import { randomBytes } from 'node:crypto'
import { chownSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { generateKeys } from '@nexgile/agent-spec/release'
import { DEV_LEDGERLY } from '../../dev/fake-business.ts'

/** The user of the image. PostgreSQL has another one and reads its folder too, so the files of that folder are open inside the volume. */
const USER = 10001
const word = () => randomBytes(24).toString('hex')

function put(file: string, text: string, user = USER): void {
  writeFileSync(file, text, { mode: file.startsWith('/keys/database/') ? 0o444 : 0o400 })
  chownSync(file, user, user)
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

/** What the files beside compose.yaml add to the settings of the trial: parts of its one area, and the services that they need. */
const features: string[] = []
const services: string[] = []

// "container" or "gvisor": the kind of walls. Without it, this trial has no sealed boxes
const walls = process.env.NEXGILE_TRY_BOXES
if (walls !== undefined) {
  if (walls !== 'container' && walls !== 'gvisor') throw new Error('NEXGILE_TRY_BOXES is "container" or "gvisor".')
  const KEY = '/keys/boxes/key'
  // the service reaches Docker as root, and has no right to read what belongs to somebody else
  const ROOT = 0
  if (!existsSync(KEY)) put(KEY, word(), ROOT)
  put('/keys/runtime/boxes-key', readFileSync(KEY, 'utf8'))
  put('/keys/boxes/boxes.yaml', `listen: 0.0.0.0:4160\nkey: { file: ${KEY} }\nimage: ${process.env.NEXGILE_BOX_IMAGE}\ndocker: { gvisor: ${walls === 'gvisor' ? 'runsc' : 'false'} }\nname: nexgile-agents-try\nunreachable: [{ name: the database, host: database, port: 5432 }]\n`, ROOT)
  features.push('sealed_box')
  services.push('boxes: { address: "http://boxes:4160", requireTls: false, key: { file: /keys/boxes-key } }')
  console.log('Made the settings of the sealed boxes.')
}

if (process.env.NEXGILE_TRY_OFFICE !== undefined) {
  const KEY = '/keys/office/key'
  if (!existsSync(KEY)) put(KEY, word())
  put('/keys/runtime/office-key', readFileSync(KEY, 'utf8'))
  put('/keys/office/office.yaml', `listen: 0.0.0.0:4170\nkey: { file: ${KEY} }\n`)
  features.push('files')
  services.push('office: { address: "http://office:4170", requireTls: false, key: { file: /keys/office-key } }')
  console.log('Made the settings of the service for files of old Office programs.')
}

if (process.env.NEXGILE_TRY_GRPC !== undefined) {
  features.push('programs')
  // compose.grpc.yaml gives the port to programs of this machine alone
  services.push('grpc: { listen: 0.0.0.0:4443, tls: in_front, reflection: true }')
  console.log('Made the settings of the gRPC interface.')
}

if (features.length > 0) {
  const settings = readFileSync('/app/infra/agent-runtime/compose/runtime.yaml', 'utf8')
  const area = '    name: Finance\n'
  if (settings.split(area).length !== 2) throw new Error('runtime.yaml has another area.')
  put('/keys/runtime/runtime.yaml', `${settings.replace(area, `${area}    features: [${features.join(', ')}]\n`)}${services.join('\n')}\n`)
}
