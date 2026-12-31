/**
 * What a journey of the web suite sets of a document before anyone opened it: its text and its lock (no API writes either). For
 * scripts/spec-document.ts, which describes the commands, and for the program that stays (scripts/e2e-program.ts).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { loadConfig } from '../src/config.ts'
import { connectDatabase } from '../src/database.ts'
import { rebuildDocumentLinks } from '../src/specs/design-docs/store.ts'

export const TEXT_COMMANDS = ['seed', 'seed-all', 'lock'] as const
export type TextCommand = (typeof TEXT_COMMANDS)[number]
export const isTextCommand = (command: unknown): command is TextCommand => (TEXT_COMMANDS as readonly unknown[]).includes(command)

/** What was asked cannot be done as it stands there; nothing was tried. */
export class TextArgumentsError extends Error {}

type Database = Pick<Awaited<ReturnType<typeof connectDatabase>>, 'withOrg'>
/** Does it, and says what it did. */
export type TextsJob = (db: Database) => Promise<string>
interface SeedText {
  document: string
  markdown: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPTIONS: Record<TextCommand, readonly string[]> = { seed: ['org', 'document', 'file'], 'seed-all': ['org', 'file', 'links'], lock: ['org', 'document', 'lock'] }

function wrong(why: string): never {
  throw new TextArgumentsError(why)
}

/** One connection for one job: nothing stays open between the tests. */
export async function withDatabase<T>(work: (db: Awaited<ReturnType<typeof connectDatabase>>) => Promise<T>): Promise<T> {
  const db = await connectDatabase(loadConfig(process.env))
  try {
    return await work(db)
  } finally {
    await db.close()
  }
}

const seed = (orgId: string, texts: readonly SeedText[], links: boolean): TextsJob => async (db) => {
  await db.withOrg(orgId, async (tx) => {
    for (const { document, markdown } of texts) {
      const sha = createHash('sha256').update(markdown).digest('hex')
      const [opened] = await tx.named('e2e.spec_document.opened')<{ one: number }>`
        select 1 as one from spec_document_snapshots where document_id = ${document} and org_id = ${orgId} limit 1`
      if (opened) throw new Error('the document was opened already: its text is its collaboration state now')
      // a new revision, as any change of the stored text is: SPC-08 keeps a document's checks per revision
      const rows = await tx.named('e2e.spec_document.seed')`
        update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1
        where id = ${document} and org_id = ${orgId} returning id`
      if (rows.length !== 1) throw new Error('no such document in that organisation')
    }
    // after all of them: a link of one may lead to another
    if (links) for (const { document } of texts) await rebuildDocumentLinks(tx, document)
  })
  return `seeded ${texts.reduce((sum, { markdown }) => sum + Buffer.byteLength(markdown), 0)} bytes`
}

const lock = (orgId: string, documentId: string, value: 'approved' | 'none'): TextsJob => async (db) => {
  await db.withOrg(orgId, async (tx) => {
    const rows = await tx.named('e2e.spec_document.lock')`update spec_documents set lock = ${value} where id = ${documentId} and org_id = ${orgId} returning id`
    if (rows.length !== 1) throw new Error('no such document in that organisation')
  })
  return `lock ${value}`
}

/** `seed-all`'s file. */
function manyTexts(file: string): SeedText[] {
  const texts = JSON.parse(readFileSync(file, 'utf8')) as SeedText[]
  if (!Array.isArray(texts) || texts.some((text) => !UUID.test(text?.document) || typeof text.markdown !== 'string')) wrong('--file holds [{ "document": <id>, "markdown": <text> }]')
  return texts
}

/** Reads the words of a command and its file; throws `TextArgumentsError` before anything is done. */
export function textsJob(command: TextCommand, words: readonly string[]): TextsJob {
  let given: Record<string, string | undefined>
  try {
    given = parseArgs({ args: [...words], options: Object.fromEntries(OPTIONS[command].map((name) => [name, { type: 'string' as const }])) }).values as typeof given
  } catch (error) {
    return wrong(error instanceof Error ? error.message.split('\n')[0]! : 'bad arguments')
  }
  const { org = '', document = '', file } = given
  if (!UUID.test(org)) wrong('--org is an id')
  if (command === 'seed-all') return seed(org, manyTexts(file ?? wrong('--file <path.json>')), given.links === 'yes')
  if (!UUID.test(document)) wrong('--org and --document are ids')
  if (command === 'seed') return seed(org, [{ document, markdown: readFileSync(file ?? wrong('--file <path.md>'), 'utf8') }], false)
  if (given.lock !== 'approved' && given.lock !== 'none') wrong('--lock is approved or none')
  return lock(org, document, given.lock as 'approved' | 'none')
}
