/**
 * "Questions in plain language" of a database, for its page in the Console (KNW-6, docs/agents/questions.md#in-the-console): what agents can be asked about
 * it by the releases of the area, and for an administrator a look at what is there, with a first description of what nobody has described yet.
 *
 * No answer holds a value of a row.
 */
import { DOCUMENT_ENGINES } from '@nexgile/agent-ontology/from-sql'
import { titleOfDatabase } from '@nexgile/agent-runtime/connectors'
import { COLUMN_RIGHTS } from '@nexgile/agent-spec/schema'
import { TableAt, TablesListed } from '@nexgile/agent-spec/studio-link'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { type Looked, MOST_DRAFTED } from '../table-desk/index.ts'
import { notThere } from './connections.ts'
import { personOf } from './people.ts'

const ONE = '/api/v1/areas/:area/connections/:connection/questions'
const params = z.object({ area: z.string(), connection: Id })
/** What a package says is seen by whoever sees its connections, and a person who builds agents wrote it. */
const READS = { who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] }, feature: 'questions' } as const
const LOOKS = { who: { kind: 'roles', roles: ['administrator'], people: true }, feature: 'questions' } as const

const Named = z.object({
  package: z.string(), id: z.string(), title: z.string(),
  /** Where it lies: `shop.orders`, or `shop.orders.lines[]` for a list in these documents. */
  place: z.string(),
  fields: z.number(),
  /** Why nobody can ask about it now, as a sentence. Null: it is in use. */
  whyNot: z.string().nullable(),
})
const Field = z.object({
  name: z.string(),
  /** Its place in the table or in the documents: `customer.name`, `lines[].sku`. */
  column: z.string(),
  title: z.string().nullable(), description: z.string().nullable(), type: z.string(), format: z.string().nullable(), currency: z.string().nullable(), isPersonal: z.boolean(),
  /** What agents may do with it in an answer. Null: no question ever touches it. */
  may: z.array(z.enum(COLUMN_RIGHTS)).nullable(),
})
const Described = Named.extend({
  packageTitle: z.string(), version: z.string(), description: z.string().nullable(), also: z.array(z.string()),
  /** By which clock a day begins. Null: UTC. */
  zone: z.string().nullable(),
  key: z.array(z.string()),
  described: z.array(Field),
  /** Which rows a role sees. `where`: the condition as the package has it, or null for every row. A role that is not here sees none. */
  rows: z.array(z.object({ role: z.string(), where: z.string().nullable() })),
  numbers: z.array(z.object({ id: z.string(), title: z.string(), description: z.string().nullable(), formula: z.string(), where: z.string().nullable(), unit: z.string().nullable() })),
})
/** `not_read`: the database gave no answer, and `message` says why. */
const Problem = z.object({ message: z.string() }).nullable()

const Content = z.record(z.string(), z.unknown())
const Drafted = z.object({
  /** As in the file of a map: objects, links and numbers. Nobody can ask about them before they stand in a release. */
  entries: z.array(z.object({ kind: z.string(), content: Content, open: z.array(Content).optional() })),
  /** Of a database of documents: out of how many a table was described, and by its fields what was noticed there. */
  seen: z.array(z.object({
    place: z.string(), documents: z.number(),
    fields: z.record(z.string(), z.object({ missing: z.number(), others: z.array(z.object({ kind: z.string(), count: z.number() })), mostly: z.string().optional() })),
  })),
  leftOut: z.array(z.object({ place: z.string(), why: z.string(), message: z.string().nullable() })),
  /** Nobody got to these, because the database stopped answering. `broke` says why. */
  missed: z.array(z.string()), broke: z.string().nullable(),
})

/** Of a connection that leads to a database. `whyNot` of one whose system answers no question of this kind. */
async function databaseOf(runtime: Runtime, area: string, connection: string): Promise<{ system: string | null; title: string | null; whyNot: 'no_database' | 'only_fixed_reads' | null }> {
  const found = await runtime.savedConnections.get(area, connection)
  if (!found) throw notThere()
  const system = found.kind === 'sql' && typeof found.settings.system === 'string' ? found.settings.system : null
  if (system === null) return { system, title: null, whyNot: 'no_database' }
  return { system, title: titleOfDatabase(system), whyNot: system === 'dynamodb' ? 'only_fixed_reads' : null }
}
async function mayLook(runtime: Runtime, area: string, connection: string): Promise<void> {
  const { whyNot } = await databaseOf(runtime, area, connection)
  if (whyNot === 'no_database') throw new HttpError('conflict', 'This connection leads to no database.', { reason: whyNot })
  if (whyNot === 'only_fixed_reads') throw new HttpError('conflict', 'DynamoDB answers no questions in plain language, only the fixed reads of a package.', { reason: whyNot })
}
/** `null`: the database gave no answer, which is no mistake of the request. */
function seenOr<T>(looked: Looked<T>): { seen: T | null; problem: { message: string } | null } {
  if (looked.kind === 'busy') throw new HttpError('conflict', 'Somebody is looking at this database at the moment. Try again when that is over.', { reason: 'busy' })
  return looked.kind === 'seen' ? { seen: looked.seen, problem: null } : { seen: null, problem: { message: looked.message } }
}

export const connectionTableRoutes = [
  route({
    ...READS,
    id: 'connections.questions',
    method: 'GET',
    path: ONE,
    summary: 'Which tables behind this connection the releases of the area describe for questions in plain language, and which agents answer them.',
    params,
    answer: z.object({
      /** Such as `mongodb`, and what people call it. Null: the connection leads to no database. */
      system: z.string().nullable(), title: z.string().nullable(),
      /** It keeps documents, so its tables are collections with fields and lists. */
      isOfDocuments: z.boolean(),
      /** `only_fixed_reads`: agents read it with the fixed reads of a package, and no question of a person becomes a query there. */
      whyNot: z.enum(['no_database', 'only_fixed_reads']).nullable(),
      packages: z.array(z.object({ name: z.string(), title: z.string(), version: z.string() })),
      tables: z.array(Named),
      /** The agents that people can talk to. `tables`: those behind this connection about which one can be asked, by their ids. */
      agents: z.array(z.object({ package: z.string(), id: z.string(), title: z.string(), tables: z.array(z.string()), /** It also answers out of the CSV, Excel and JSON files of a conversation. */ takesFiles: z.boolean() })),
      /** The address of Studio, where the map with these descriptions is written and approved. Null: the settings file names none. */
      studio: z.string().nullable(),
    }),
    async handle({ runtime, area, params: { connection } }) {
      const database = await databaseOf(runtime, area, connection)
      const named = await runtime.tableDesk.named({ area, connection })
      return { ...database, isOfDocuments: (DOCUMENT_ENGINES as readonly string[]).includes(database.system ?? ''), ...named, studio: runtime.settings.studio?.address ?? null }
    },
  }),
  route({
    ...READS,
    id: 'connections.questions.table',
    method: 'GET',
    path: `${ONE}/table`,
    summary: 'What the releases say about one table, or about a collection with the lists in its documents: its fields in words, what agents may do with each, whose rows a role sees, and the numbers with one meaning.',
    params,
    query: z.object({ place: z.string().min(1).max(700) }),
    answer: z.object({ tables: z.array(Described) }),
    async handle({ runtime, area, params: { connection }, query: { place } }) {
      await databaseOf(runtime, area, connection)
      const tables = await runtime.tableDesk.at({ area, connection }, place)
      if (tables.length === 0) throw new HttpError('not_found', 'No release of this area describes such a table.')
      return { tables }
    },
  }),
  route({
    ...LOOKS,
    id: 'connections.questions.look',
    method: 'POST',
    path: `${ONE}/look`,
    summary: 'Asks the database which tables or collections it has, with the account of the connection. It reads names and counts, and no value. It stands in the record of the area.',
    params,
    body: z.strictObject({}),
    answer: z.object({ seen: TablesListed.nullable(), problem: Problem }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { connection } }) {
      await mayLook(runtime, area, connection)
      return seenOr(await runtime.tableDesk.list({ area, connection }, personOf(caller).id))
    },
  }),
  route({
    ...LOOKS,
    id: 'connections.questions.draft',
    method: 'POST',
    path: `${ONE}/drafts`,
    summary: 'Makes a first description of some tables. Of documents it looks at up to 1,000 of each collection, and says which fields are missing in some and which have two kinds. Nothing is kept, and nobody can ask about a draft.',
    params,
    body: z.strictObject({ tables: z.array(TableAt).min(1).max(MOST_DRAFTED) }),
    answer: z.object({ seen: Drafted.nullable(), problem: Problem }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { connection }, body: { tables } }) {
      await mayLook(runtime, area, connection)
      return seenOr(await runtime.tableDesk.draft({ area, connection }, tables, personOf(caller).id)) as { seen: z.input<typeof Drafted> | null; problem: { message: string } | null }
    },
  }),
]
