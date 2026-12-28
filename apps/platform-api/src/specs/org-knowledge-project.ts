/**
 * KB-3: the organisation's knowledge project. A spec document belongs to a project, and the organisation's own
 * knowledge has none, so the documents of the organisation's notes live in one project per organisation of the kind
 * `org_knowledge` (migration 0105), made when the first is needed:
 *
 * - its visibility is the organisation's, so every member reads its documents and owners and admins edit them
 *   (SPC-01's roles), and `authz.ts` gives nothing else in it (`ORG_KNOWLEDGE_ACTIONS`): its project routes answer 404;
 * - no project list, search, count or limit shows it (`viewableProjectCondition`, and `kind = 'project'` in the counts of
 *   store.ts);
 * - its key is an ordinary one (notifications and links validate keys), which nobody sees: a person's project that
 *   asks for it gets it, and the knowledge project moves to another free key in the same transaction
 *   (`freeKeyForProject`).
 */
import type { OrgTx } from '@nexgile/db'
import { privateAreaKey } from './private-areas/keys.ts'

/** The knowledge project's name (never shown in the app: its pages are the notes'). */
export const ORG_KNOWLEDGE_PROJECT_NAME = 'Organisation knowledge'

const KEY_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

/** A key of the knowledge project: `KB` and four random letters or digits (a valid project key). */
export function orgKnowledgeKey(random: (n: number) => number = (n) => Math.floor(Math.random() * n)): string {
  let key = 'KB'
  for (let i = 0; i < 4; i++) key += KEY_CHARS[random(KEY_CHARS.length)]
  return key
}

async function keyUsed(tx: OrgTx, key: string): Promise<boolean> {
  const rows = await tx.named('specs.org_knowledge.key_used')`select 1 from spec_projects where org_id = ${tx.orgId} and key = ${key}`
  return rows.length > 0
}

async function freeKey(tx: OrgTx, make: () => string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const key = make()
    if (!(await keyUsed(tx, key))) return key
  }
  throw new Error('specs.org_knowledge: no free key after 20 tries')
}

/** The organisation's knowledge project, or null when it has none yet. */
export async function findOrgKnowledgeProject(tx: OrgTx): Promise<{ id: string; key: string } | null> {
  const rows = await tx.named('specs.org_knowledge.find')<{ id: string; key: string }>`
    select id, key from spec_projects where org_id = ${tx.orgId} and kind = 'org_knowledge'`
  return rows[0] ?? null
}

/**
 * The organisation's knowledge project, made when it has none (two transactions that make it at once end with one:
 * the unique index of 0106 lets the second insert do nothing, and it reads the first's).
 */
export async function ensureOrgKnowledgeProject(tx: OrgTx, opts: { now?: Date; random?: (n: number) => number } = {}): Promise<{ id: string; key: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const found = await findOrgKnowledgeProject(tx)
    if (found) return found
    const id = Bun.randomUUIDv7()
    const at = opts.now ?? new Date()
    const key = await freeKey(tx, () => orgKnowledgeKey(opts.random))
    // `do nothing` for either unique index: another transaction made the project, or took the key meanwhile
    const rows = await tx.named('specs.org_knowledge.insert')<{ id: string; key: string }>`
      insert into spec_projects (id, org_id, key, name, description, visibility, created_by, created_at, updated_at, kind)
      values (${id}, ${tx.orgId}, ${key}, ${ORG_KNOWLEDGE_PROJECT_NAME}, null, 'organisation', null, ${at}, ${at}, 'org_knowledge')
      on conflict do nothing
      returning id, key`
    if (rows[0]) return rows[0]
  }
  throw new Error('specs.org_knowledge: the knowledge project could not be made')
}

/**
 * Before a person's project takes `key` (a new project, or a new key): when the knowledge project or somebody's private area (KNW-3)
 * has it, that one moves to another free key, so the person never sees a key taken by a project they cannot see.
 */
export async function freeKeyForProject(tx: OrgTx, key: string, opts: { random?: (n: number) => number } = {}): Promise<void> {
  await tx.openPrivateAreas(async () => {
    const rows = await tx.named('specs.org_knowledge.has_key')<{ id: string; kind: string }>`
      select id, kind from spec_projects where org_id = ${tx.orgId} and key = ${key} and kind in ('org_knowledge', 'private') for update`
    const project = rows[0]
    if (!project) return
    const next = project.kind === 'private' ? await freeKey(tx, () => privateAreaKey(opts.random)) : await freeKey(tx, () => orgKnowledgeKey(opts.random))
    await tx.named('specs.org_knowledge.rekey')`update spec_projects set key = ${next} where id = ${project.id} and org_id = ${tx.orgId}`
  })
}
