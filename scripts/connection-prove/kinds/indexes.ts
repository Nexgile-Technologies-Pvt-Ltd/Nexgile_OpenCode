/** `connection:prove index <store>` (RDY-4): an index of the company, which is only read, or one that the Runtime may make for itself. */
import { aboutStore, CompanyIndexLines, companyIndexProblem, CompanyIndexSchema, ownNamesOf, STORE_NAMES, type StoreName } from '../../../packages/agent-runtime/src/connectors/company-index/index.ts'
import { indexDoor, indexPlan, Proof } from '../../../packages/agent-runtime/src/proof/index.ts'
import { CannotSignIn } from '../cannot-sign-in.ts'
import { secretFor, settingsIn, wrongIn } from './files.ts'
import type { Asked, Prepared } from './prepared.ts'

export const INDEXES = STORE_NAMES
export const titleOfIndex = (store: StoreName): string => aboutStore(store).title
/** As many as most models for a search have. */
const NUMBERS = 1_024
const MODEL = 'text-embedding-005'

export async function prepareIndex({ system, terminal, fetch, options }: Asked): Promise<Prepared> {
  const store = system as StoreName
  const { title } = aboutStore(store)
  const file = options.settings
  const given = { store, base: 'check', ...settingsIn(file, 'settings', exampleOfIndex(store)) }
  if (given.store !== store) throw wrongIn(file!, `it is for ${String(given.store)}, and not for ${store}.`)
  const problem = companyIndexProblem(given)
  if (problem !== null) throw wrongIn(file!, problem)
  const written = CompanyIndexSchema.parse(given)
  const settings = options['reads-only'] && written.use === 'write' ? null : written
  if (settings === null) throw new CannotSignIn('These settings are for an index that the Runtime makes for itself, and nothing is there to be read: leave "--reads-only" out.')
  const size = Number(options.numbers ?? NUMBERS)
  if (!Number.isInteger(size) || size < 2 || size > 16_000) throw new CannotSignIn('"--numbers" says how many numbers the vectors of your model have, such as 1024.')
  const secret = await secretFor(terminal, 'index', settings as never, 'the connection')
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings, secret }), fetch })
  const door = indexDoor(lines, { areaId: 'check', connection: 'to-prove', settings, filesModel: MODEL })
  const { url, host, port, project, region, database, index } = settings
  const at = url ?? (host === undefined ? [project, region].filter(Boolean).join(' ') : `${host}${port === undefined ? '' : `:${port}`}`)
  const makes = settings.use === 'write'
  const begin: Prepared['begin'] = (more) => {
    const proof: Proof = new Proof(indexPlan({ door, size, makes: (name) => proof.makes(name), isGone: (name) => proof.isGone(name) }), more)
    return proof
  }
  return {
    system, title, with: 'real_account', place: { id: `${store} ${at} ${database ?? ''}`.trim(), name: index ?? database ?? at }, makes,
    says: makes ? ['The check makes an index of its own there, writes 10,000 made-up parts into it, and takes it away again. It touches no other one.'] : [`The check only reads the index "${index}". No word that stands in it comes into the report.`],
    begin,
    ...(makes && { clear: (names, signal) => begin({ atOnce: signal }).takesAway(names) }),
    close: () => Promise.resolve(lines.close()),
  }
}

export function exampleOfIndex(store: StoreName): string {
  const { example, over, ways, google, hasDatabase, texts, signsAs } = aboutStore(store)
  const place = google ? [`project: ${example}`, `region: ${google.regions.includes('eu') ? 'eu' : 'europe-west4'}`] : over === 'http' ? [`url: ${example}`, ...(hasDatabase ? ['database: search'] : [])] : [`host: ${example}`, 'database: search']
  const way = ways[0] === 'aws' ? ['sign_in:', `  aws: { service: ${signsAs}, region: eu-central-1 }`] : [`sign_in: ${ways[0]}`, ...(ways[0] === 'password' ? ['user: nexgile'] : [])]
  const use = ownNamesOf(store) === null ? ['use: read', 'index: Handbook', 'fields: { text: text, rights: groups }', 'rights: groups'] : ['use: write', ...(texts === 'must' ? ['texts: { reason: The documents are public }'] : [])]
  return `${[...place, ...way, ...use].join('\n')}\n`
}
