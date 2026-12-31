/**
 * The very large product of the walk (WLK-4), made up: features with their requirements and designs (`seedLargeProduct`),
 * work items (`seedLargeProject`), files in Knowledge and talks with the agent. Beside it another organisation with a
 * small product, whose people must notice nothing.
 */
import type { SQL } from 'bun'
import { FINGERPRINT_VERSION } from '../../../apps/platform-api/src/knowledge/copies/fingerprint.ts'
import { STATE_READ_VERSION } from '../../../apps/platform-api/src/knowledge/states/find.ts'
import { VALIDITY_READ_VERSION } from '../../../apps/platform-api/src/knowledge/validity/find.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../apps/platform-api/src/specs/store.ts'
import { largeFeatureText, seedLargeProduct, type LargeProduct } from '../../../apps/platform-api/src/specs/seed-large-product.ts'
import { seedLargeProject } from '../../../apps/platform-api/src/specs/work-items/seed-large.ts'
import type { OrgsWorld, Person } from '../../../apps/platform-api/test/helpers/two-orgs.ts'

export interface Size {
  features: number
  designs: number
  specs: number
  files: number
  messages: number
  items: number
}
/** The size that the plan names; a smaller walk takes a share of it. */
export const LARGE: Size = { features: 1_000, designs: 1_000, specs: 100, files: 1_000, messages: 20_000, items: 5_000 }
export const sizeAt = (scale: number): Size =>
  Object.fromEntries(Object.entries(LARGE).map(([what, count]) => [what, Math.max(what === 'messages' ? 40 : 10, Math.round(count * Math.min(1, scale)))])) as unknown as Size

export interface Product extends LargeProduct {
  orgId: string
  projectId: string
  key: string
  /** The requirements of each change, in the order of `specIds`. */
  specDocumentIds: string[]
  /** The feature above each feature; null at the top. */
  parentOf: Map<string, string | null>
  /** Features that nobody moves by chance: the walk moves them itself. */
  held: Set<string>
  /** The name in the address of each feature, design and change, by its id. */
  nameOf: Map<string, string>
  /** Each work item's key and id. */
  items: Array<{ key: string; id: string }>
  fileIds: string[]
  /** The whole text of each file, by its id. */
  fileTexts: Map<string, string>
  /** The talks of each person, by the person's id. */
  chatIds: Map<string, string[]>
}

export type Role = 'admin' | 'editor' | 'viewer'

const MESSAGES_PER_CHAT = 20

/** Makes and fills a project of `orgId`. `people` are members with their role; the first one of them wrote the comments. */
export async function fillProduct(w: OrgsWorld, input: { orgId: string; owner: Person; people: ReadonlyArray<{ person: Person; role: Role }>; key: string; name: string; size: Size }): Promise<Product> {
  const { orgId, owner, people, key, name, size } = input
  const context: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: Date.now }
  const actor = { userId: owner.userId, source: 'person' as const }
  const project = await w.t.db.withOrg(orgId, async (tx) => {
    const made = await createProject(tx, context, actor, { name, key, description: 'Made up', visibility: 'private' })
    for (const { person, role } of people) await putMember(tx, context, actor, made.id, person.userId, role)
    return made
  }, { userId: owner.userId })
  const other = people.find(({ role }) => role === 'editor')?.person.userId
  const product = await seedLargeProduct(w.t.db, { orgId, projectId: project.id, ownerId: owner.userId, ...(other ? { otherId: other } : {}), features: size.features, designs: size.designs, specs: size.specs, numbered: true })
  await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: Date.now } as Parameters<typeof seedLargeProject>[1], { orgId, projectKey: key, items: size.items, seed: 4 })
  const items = (await w.t.admin<Array<{ id: string; number: number }>>`select id, number from work_items where project_id = ${project.id} order by number`).map((one) => ({ id: one.id, key: `${key}-${one.number}` }))
  const fileTexts = await fillFiles(w.t.admin, { orgId, projectId: project.id, by: owner.userId, count: size.files })
  const chatIds = await fillChats(w.t.admin, { orgId, projectId: project.id, people: [owner, ...people.map(({ person }) => person)].map((one) => one.userId), messages: size.messages })
  const documents = await w.t.admin<Array<{ id: string; specId: string }>>`select id, spec_id as "specId" from spec_documents where project_id = ${project.id} and kind = 'requirements'`
  const ofSpec = new Map(documents.map((one) => [one.specId, one.id]))
  const features = await w.t.admin<Array<{ id: string; parentId: string | null }>>`select id, parent_id as "parentId" from spec_documents where project_id = ${project.id} and kind = 'feature'`
  const names = await w.t.admin<Array<{ id: string; name: string }>>`
    select id, name from spec_documents where project_id = ${project.id} and kind in ('feature', 'system_design') union all select id, slug from specs where project_id = ${project.id}`
  await w.t.admin`analyze`
  return {
    ...product, orgId, projectId: project.id, key, items, held: new Set(), fileIds: [...fileTexts.keys()], fileTexts, chatIds,
    nameOf: new Map(names.map((one) => [one.id, one.name])),
    specDocumentIds: product.specIds.map((id) => ofSpec.get(id)!),
    parentOf: new Map(features.map((one) => [one.id, one.parentId])),
  }
}

const textOf = (passages: readonly string[]) => passages.join('\n\n')

/** Of so many files, two say nearly the same. */
const SIMILAR = 25

/** Files that are read and compared already, with four passages each: the jobs of an upload are long over. */
async function fillFiles(sql: SQL, { orgId, projectId, by, count }: { orgId: string; projectId: string; by: string; count: number }): Promise<Map<string, string>> {
  const files = Array.from({ length: count }, (_, n) => ({ id: Bun.randomUUIDv7(), name: `handbook-${n + 1}.md`, passages: Array.from({ length: 4 }, (_, p) => largeFeatureText(`Page ${p + 1} of handbook ${n + 1}`, n * 4 + p).slice(0, 1_000)) }))
  for (let from = 0; from < files.length; from += 200) {
    const v = { v: files.slice(from, from + 200).map((one) => ({ ...one, size: Buffer.byteLength(textOf(one.passages)), sha: new Bun.CryptoHasher('sha256').update(textOf(one.passages)).digest('hex') })) }
    await sql.begin(async (tx) => {
      await tx`
        insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, compared_version, state_read, valid_read)
        select f.id, ${orgId}, ${projectId}, f.name, 'file', 1, 'ready', ${by}, ${FINGERPRINT_VERSION}, ${STATE_READ_VERSION}, ${VALIDITY_READ_VERSION} from jsonb_to_recordset((${v}::jsonb) -> 'v') as f(id uuid, name text)`
      await tx`
        insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state)
        select f.id, ${orgId}, 'knowledge', 'objects', 'walk/' || f.id, f.name, 'text/markdown', f.size, 'ready' from jsonb_to_recordset((${v}::jsonb) -> 'v') as f(id uuid, name text, size int)`
      await tx`
        insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by)
        select ${orgId}, f.id, 1, f.id, 'text/markdown', f.size, f.sha, ${by} from jsonb_to_recordset((${v}::jsonb) -> 'v') as f(id uuid, size int, sha text)`
      await tx`
        insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
        select ${orgId}, f.id, 1, ${projectId}, p.n - 1, array[f.name], f.name, p.text
        from jsonb_to_recordset((${v}::jsonb) -> 'v') as f(id uuid, name text, passages jsonb), jsonb_array_elements_text(f.passages) with ordinality as p(text, n)`
    })
  }
  const pairs = files.filter((_, n) => n % SIMILAR < 2).map((one) => one.id)
  for (let n = 0; n + 1 < pairs.length; n += 2) {
    const [a, b] = [pairs[n]!, pairs[n + 1]!].sort()
    await sql`insert into knowledge_similar_files (org_id, file_id, other_id, agreement) values (${orgId}, ${a}, ${b}, ${80 + (n % 20)})`
  }
  return new Map(files.map((one) => [one.id, textOf(one.passages)]))
}

/** Talks with the agent, in turn for each person: a question and an answer, again and again. */
async function fillChats(sql: SQL, { orgId, projectId, people, messages }: { orgId: string; projectId: string; people: readonly string[]; messages: number }): Promise<Map<string, string[]>> {
  const chats = Array.from({ length: Math.max(people.length, Math.ceil(messages / MESSAGES_PER_CHAT)) }, (_, n) => ({ id: Bun.randomUUIDv7(), user_id: people[n % people.length]!, title: `How does page ${n + 1} work?` }))
  await sql`
    insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at)
    select c.id, ${orgId}, ${projectId}, c.user_id, c.title, now() - interval '9 days', now() - interval '1 day' from jsonb_to_recordset((${{ v: chats }}::jsonb) -> 'v') as c(id uuid, user_id uuid, title text)`
  const each = Math.max(2, Math.round(messages / chats.length))
  await sql`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, seq, created_at, finished_at)
    select gen_random_uuid(), ${orgId}, c.id, case when n % 2 = 1 then 'person' else 'agent' end,
      case when n % 2 = 1 then 'What happens in case ' || n || '?' else 'The page says: the entry is kept for ' || (30 * (n % 12 + 1)) || ' days.' end,
      'done', 0, now() - interval '9 days' + n * interval '1 minute', now() - interval '9 days' + n * interval '1 minute'
    from jsonb_to_recordset((${{ v: chats }}::jsonb) -> 'v') as c(id uuid), generate_series(1, ${each}::int) as n`
  return new Map([...Map.groupBy(chats, (one) => one.user_id)].map(([user, own]) => [user, own.map((one) => one.id)]))
}
