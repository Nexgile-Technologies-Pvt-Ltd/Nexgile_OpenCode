/**
 * REG-2 against PostgreSQL: the job `knowledge.compare`, the groups people see, and which file counts.
 *
 * - Three versions of a policy are one group; another policy from the same template, an empty file, a scan without text and
 *   an image are in none; a new version, a move and a deletion change the groups.
 * - "This one counts": the search shows it first and the others after it, marked; an agent gets it alone, and is told how
 *   many copies were left out. Undo, "counts again" and "both count" give back what was there before.
 * - Rights: a person sees and counts only files they may read, and changes only files they may manage; a project's file
 *   never replaces the organisation's.
 * - A new file is compared with 10,000 others in under a second.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Db, OrgTx } from '@nexgile/db'
import { KnowledgeComparison, KnowledgeCopies, type KnowledgeHit } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { createAgentKnowledgeSearch } from '../../agent-context.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { lockKnowledge } from '../../files.ts'
import { replaceChunks } from '../../ingest.ts'
import { rereadFile } from '../../languages.ts'
import { refuseForSecret } from '../../refuse.ts'
import { removeFile } from '../../removal/remove.ts'
import { createPgKnowledgeRetriever } from '../../retrieve.ts'
import { compareFile, runCompare } from '../compare-job.ts'
import { listCopies } from '../store.ts'
import { useCopiesSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kcopy')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`kcopy-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// changes are 60 a minute for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
  useCopiesSwitch(() => true)
})

let made = 0
/** A project of its own for each test: `editor` may change its files, `viewer` read them, `member` and `outsider` nothing. */
async function project(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: `Copies ${++made}`, key: `KC${made}`, description: 'REG-2', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}

/** `count` words that no other `topic` has, always the same ones. */
const prose = (topic: string, count: number) => Array.from({ length: count }, (_, i) => `${topic}${((i * 7919) % 9973).toString(36)}${(i + 1) % 12 === 0 ? '.' : ''}`).join(' ')
const LEGAL = 'This policy applies to all staff, contractors and visitors of the company. Questions go to the people team. The policy is reviewed once a year and whenever the law changes.'
const policy = (topic: string, allowance: string) => `# ${topic} policy\n\n## Purpose\n\n${prose(`${topic}purpose`, 80)}\n\n## Allowances\n\nThe ${topic} allowance is ${allowance} a day.\n\n${prose(`${topic}rules`, 200)}\n\n## Scope\n\n${LEGAL}`

const passages = (markdown: string) => chunkMarkdown(markdown).map((k) => ({ path: k.headingPath, text: k.text }))
const add = (projectId: string | null, name: string, markdown: string, day = 1) =>
  addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: passages(markdown), versions: [{ version: 1, uploadedAt: new Date(Date.UTC(2026, 0, day)) }] })

const run = () => runCompare({ db: w.t.db, signal: new AbortController().signal, log: w.deps.logger })
const list = async (who: Person, projectId: string | null) => {
  const res = await w.call(who, 'GET', projectId === null ? `/api/v1/orgs/${A}/knowledge-copies` : `/api/v1/orgs/${A}/spec-projects/${projectId}/knowledge-copies`)
  expect(res.status).toBe(200)
  return KnowledgeCopies.parse(res.body)
}
const names = (copies: KnowledgeCopies) => copies.groups.map((g) => g.files.map((f) => f.name))
const decide = async (who: Person, fileId: string, decision: string, others?: string[]) => {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/knowledge/${fileId}/copies`, { decision, ...(others ? { others } : {}) })
  return res.status === 204 ? 204 : `${res.status} ${res.body.error.code}${res.body.error.details?.reason ? ` ${res.body.error.details.reason}` : ''}`
}
const search = async (who: Person, projectId: string, q: string): Promise<KnowledgeHit[]> => {
  const res = await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/knowledge/search?q=${encodeURIComponent(q)}`)
  expect(res.status).toBe(200)
  return res.body.hits
}
/** The hits by their files, in the search's order: a file has two hits at most. */
const byFile = (hits: readonly KnowledgeHit[]) => [...new Map(hits.map((h) => [h.fileId, h.replacedBy?.id])).entries()]
const file = async (who: Person, id: string) => (await w.call(who, 'GET', `/api/v1/orgs/${A}/knowledge/${id}`)).body.file

/** Three versions of one policy in a project, compared. */
async function threeVersions(topic: string, projectId: string) {
  const ids = [
    await add(projectId, `${topic} policy 2024.docx`, policy(topic, '40 euros'), 1),
    await add(projectId, `${topic} policy 2025.docx`, policy(topic, '45 euros'), 2),
    await add(projectId, `${topic} policy 2026 final.docx`, `${policy(topic, '52 euros')}\n\nReceipts are kept for ten years.`, 3),
  ] as const
  await run()
  return ids
}

describe('the groups', () => {
  test('three versions of a policy are one, newest first; another policy of the template is in none', async () => {
    const at = await project()
    await threeVersions('walnut', at)
    await add(at, 'cedar policy 2026.docx', policy('cedar', '30 euros'))
    await run()
    const copies = await list(P.viewer, at)
    expect(names(copies)).toEqual([['walnut policy 2026 final.docx', 'walnut policy 2025.docx', 'walnut policy 2024.docx']])
    expect(copies).toMatchObject({ total: 1, open: 1, waiting: 0 })
    const [first, ...others] = copies.groups[0]!.files
    expect(first).toMatchObject({ agreement: null, joined: false, replacedBy: null, canReplace: false, changedAt: '2026-01-03T00:00:00.000Z', contentType: 'text/markdown', sizeBytes: 10 })
    for (const f of others) {
      expect(f.agreement).toBeGreaterThan(60)
      expect(f.agreement).toBeLessThan(100)
    }
    expect((await list(P.editor, at)).groups[0]!.files.every((f) => f.canReplace)).toBe(true)
  })

  test('an empty file, a scan without text, an image and a line of text are in none', async () => {
    const at = await project()
    const words = 'The image shows the northern gate of the depot with its two cameras, the barrier, the keypad and the emergency telephone, seen from the street in the late afternoon.'
    for (const name of ['empty a.txt', 'empty b.txt']) await add(at, name, '')
    for (const name of ['scan a.pdf', 'scan b.pdf']) await add(at, name, '# Scan')
    for (const name of ['line a.txt', 'line b.txt']) await add(at, name, 'Call the landlord back about the boiler.')
    for (const name of ['gate a.png', 'gate b.png']) {
      const id = await add(at, name, words)
      await w.t.admin`update knowledge_versions set content_type = 'image/png' where file_id = ${id}`
    }
    await run()
    expect(await list(P.viewer, at)).toEqual({ groups: [], total: 0, open: 0, waiting: 0 })
    const [kept] = await w.t.admin`select count(*)::int as n from knowledge_fingerprints p join knowledge_files f on f.id = p.file_id where f.project_id = ${at}`
    expect(kept!.n).toBe(0)
  })

  test('two recordings of one meeting are one, with the type of their files', async () => {
    const at = await project()
    for (const [i, name] of ['Meeting.mp3', 'Meeting (2).mp3'].entries()) {
      const id = await add(at, name, policy('hazel', '20 euros'), i + 1)
      await w.t.admin`update knowledge_versions set content_type = 'audio/mpeg' where file_id = ${id}`
    }
    await run()
    const copies = await list(P.viewer, at)
    expect(copies.groups.map((g) => g.files.map((f) => [f.name, f.contentType]))).toEqual([
      [
        ['Meeting (2).mp3', 'audio/mpeg'],
        ['Meeting.mp3', 'audio/mpeg'],
      ],
    ])
  })

  test('follow a new version, a move and a deletion, and say while files wait', async () => {
    const at = await project()
    const other = await project()
    const [oldest, , newest] = await threeVersions('maple', at)
    // a new version about something else
    await w.t.db.withOrg(A, (tx) => replaceChunks(tx, { fileId: oldest, version: 1, projectId: at, chunks: chunkMarkdown(policy('poplar', '10 euros')) }))
    expect((await list(P.viewer, at)).waiting).toBe(1)
    await run()
    expect(names(await list(P.viewer, at))).toEqual([['maple policy 2026 final.docx', 'maple policy 2025.docx']])
    // a project's files and another's are never in one search, and in no group
    expect((await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/knowledge/${newest}`, { projectId: other })).status).toBe(200)
    await run()
    expect((await list(P.viewer, at)).groups).toEqual([])
    expect((await list(P.viewer, other)).groups).toEqual([])
    expect((await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/knowledge/${newest}`, { projectId: at })).status).toBe(200)
    await run()
    expect((await list(P.viewer, at)).total).toBe(1)
    expect((await w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/knowledge/${newest}`)).status).toBe(204)
    expect((await list(P.viewer, at)).groups).toEqual([])
    const [left] = await w.t.admin`select (select count(*) from knowledge_fingerprints where file_id = ${newest})::int as prints, (select count(*) from knowledge_similar_files where ${newest} in (file_id, other_id))::int as pairs`
    expect(left).toEqual({ prints: 0, pairs: 0 })
  })

  test('nothing is kept of a text that is refused', async () => {
    const at = await project()
    const [, middle, newest] = await threeVersions('alder', at)
    await w.t.db.withOrg(A, (tx) => refuseForSecret(tx, undefined, { fileId: newest, version: 1 }, { rule: 'aws-access-key', line: 3 }, 'test'))
    const [left] = await w.t.admin`select count(*)::int as prints from knowledge_fingerprints where file_id = ${newest}`
    expect(left).toEqual({ prints: 0 })
    const after = await list(P.viewer, at)
    expect(after.groups[0]!.files.map((f) => f.id)).not.toContain(newest)
    expect(after.groups[0]!.files.map((f) => f.id)).toContain(middle)
  })

  test('two files that became ready at the same moment find each other', async () => {
    const at = await project()
    const ids = await Promise.all([add(at, 'elm rules a.txt', policy('elm', '1 euro')), add(at, 'elm rules b.txt', policy('elm', '2 euros'))])
    await Promise.all(ids.map((id) => compareFile(w.t.db, A, id)))
    expect((await list(P.viewer, at)).total).toBe(1)
  })

  test('a file waits until its pairs are stored: after a run that ended before, and with a new text meanwhile', async () => {
    const at = await project()
    const ids = await threeVersions('rowan', at)
    const [oldest, , newest] = ids
    /** The database, where something happens after the fingerprint is stored and before the pairs are. */
    const between = (then: () => Promise<void>): Pick<Db, 'withOrg'> => ({
      withOrg: async (orgId, fn, options) => {
        if (options?.name === 'knowledge.compare.pairs') await then()
        return w.t.db.withOrg(orgId, fn, options)
      },
    })
    const newText = (id: string, text: string) => w.t.db.withOrg(A, (tx) => replaceChunks(tx, { fileId: id, version: 1, projectId: at, chunks: chunkMarkdown(text) }))
    const pairless = async (id: string) => w.t.admin`delete from knowledge_similar_files where file_id = ${id} or other_id = ${id}`

    // the page that asks now is told to ask again
    await newText(newest, policy('rowan', '54 euros'))
    await pairless(newest)
    let meanwhile: KnowledgeCopies | undefined
    await compareFile(between(async () => void (meanwhile = await list(P.viewer, at))), A, newest)
    expect(meanwhile).toMatchObject({ waiting: 1, groups: [{ total: 2 }] })
    expect(await list(P.viewer, at)).toMatchObject({ waiting: 0, groups: [{ total: 3 }] })

    // the program ends
    await newText(newest, policy('rowan', '55 euros'))
    await pairless(newest)
    await expect(compareFile(between(() => Promise.reject(new Error('stopped'))), A, newest)).rejects.toThrow('stopped')
    expect((await list(P.viewer, at)).waiting).toBe(1)
    await run()
    expect(await list(P.viewer, at)).toMatchObject({ waiting: 0, groups: [{ total: 3 }] })

    // another text comes: what was compared was the one before
    await newText(oldest, policy('rowan', '41 euros'))
    await compareFile(between(() => newText(oldest, policy('juniper', '9 euros'))), A, oldest)
    expect((await list(P.viewer, at)).waiting).toBe(1)
    await run()
    expect(names(await list(P.viewer, at))).toEqual([['rowan policy 2026 final.docx', 'rowan policy 2025.docx']])
  })

  test('a comparison that ends while the groups are read is still waited for', async () => {
    const at = await project()
    await threeVersions('hazel', at)
    await add(at, 'hazel policy 2027.docx', policy('hazel', '60 euros'), 4)
    const meanwhile = await w.t.db.withOrg(
      A,
      (tx) => {
        /** The fourth file is compared right after the pairs were read. */
        const named = (name: string) => async (...query: Parameters<ReturnType<OrgTx['named']>>) => {
          const rows = await tx.named(name)(...query)
          if (name === 'knowledge.copies.pairs') await run()
          return rows
        }
        return listCopies(new Proxy(tx, { get: (of, key) => (key === 'named' ? named : Reflect.get(of, key)) }), P.viewer.userId, at)
      },
      { userId: P.viewer.userId },
    )
    expect(meanwhile).toMatchObject({ waiting: 1, groups: [{ total: 3 }] })
    expect(await list(P.viewer, at)).toMatchObject({ waiting: 0, groups: [{ total: 4 }] })
  })

  test('where two texts differ, for a person who may read both', async () => {
    const at = await project()
    const [oldest, , newest] = await threeVersions('birch', at)
    const compare = (who: Person, one: string, two: string) => w.call(who, 'GET', `/api/v1/orgs/${A}/knowledge/${one}/copies/${two}`)
    const res = await compare(P.viewer, oldest, newest)
    expect(res.status).toBe(200)
    const both = KnowledgeComparison.parse(res.body)
    expect([both.from, both.to]).toEqual([{ id: oldest, name: 'birch policy 2024.docx', version: 1, cut: false }, { id: newest, name: 'birch policy 2026 final.docx', version: 1, cut: false }])
    const lines = both.hunks.flatMap((h) => h.lines).filter((l) => l.kind !== 'same' && l.text !== '')
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ['removed', 'The birch allowance is 40 euros a day.'],
      ['added', 'The birch allowance is 52 euros a day.'],
      ['added', 'Receipts are kept for ten years.'],
    ])
    expect(both.stats).toMatchObject({ addedLines: 1, removedLines: 0, changedLines: 1 })
    expect(both.agreement).toBeGreaterThan(60)
    const hidden = await add(await project(), 'birch policy 2023.docx', policy('birch', '39 euros'))
    expect((await compare(P.member, oldest, newest)).status).toBe(404)
    expect((await compare(P.outsider, oldest, newest)).status).toBe(404)
    await w.t.admin`delete from spec_project_members where user_id = ${P.viewer.userId} and project_id = (select project_id from knowledge_files where id = ${hidden})`
    expect((await compare(P.viewer, oldest, hidden)).status).toBe(404)
  })
})

describe('this one counts', () => {
  test('the search shows it first and the others after it; undo gives back what was there', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('spruce', at)
    const before = (await search(P.viewer, at, 'spruce allowance')).map((h) => h.fileId)
    expect(new Set(before)).toEqual(new Set([oldest, middle, newest]))

    expect(await decide(P.editor, middle, 'only_this', [oldest, newest])).toBe(204)
    const hits = await search(P.viewer, at, 'spruce allowance')
    expect(hits[0]).toMatchObject({ fileId: middle, name: 'spruce policy 2025.docx' })
    expect(hits[0]!.replacedBy).toBeUndefined()
    expect(byFile(hits)).toHaveLength(3)
    expect(byFile(hits).slice(1).map(([, by]) => by)).toEqual([middle, middle])
    expect(hits.at(-1)!.replacedBy).toEqual({ id: middle, name: 'spruce policy 2025.docx' })
    expect((await file(P.viewer, oldest)).replacedBy).toEqual({ id: middle, name: 'spruce policy 2025.docx' })
    expect((await file(P.viewer, middle)).replacedBy).toBeNull()
    const copies = await list(P.viewer, at)
    expect(copies).toMatchObject({ total: 1, open: 0 })
    expect(names(copies)).toEqual([['spruce policy 2025.docx', 'spruce policy 2026 final.docx', 'spruce policy 2024.docx']])

    // another choice on top of it, and back again, one after the other
    expect(await decide(P.editor, newest, 'only_this', [oldest, middle])).toBe(204)
    expect((await file(P.viewer, middle)).replacedBy.id).toBe(newest)
    expect(await decide(P.editor, newest, 'undo')).toBe(204)
    expect([(await file(P.viewer, oldest)).replacedBy?.id, (await file(P.viewer, middle)).replacedBy, (await file(P.viewer, newest)).replacedBy?.id]).toEqual([middle, null, middle])
    expect(await decide(P.editor, middle, 'undo')).toBe(204)
    expect((await search(P.viewer, at, 'spruce allowance')).map((h) => h.fileId)).toEqual(before)
    expect(await decide(P.editor, middle, 'undo')).toBe('409 conflict nothing_to_undo')
    expect((await list(P.viewer, at)).open).toBe(1)
  })

  test('an agent gets the one that counts alone, and is told how many copies were left out', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('willow', at)
    expect(await decide(P.editor, newest, 'only_this', [oldest, middle])).toBe(204)
    const client = await mcp(P.viewer)
    try {
      const ask = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as unknown as { structuredContent: { hits: KnowledgeHit[]; replacedLeftOut?: number; replacedBy?: unknown }; content: Array<{ text: string }> }
      const found = await ask('search_knowledge', { project: at, query: 'willow allowance' })
      expect(byFile(found.structuredContent.hits)).toEqual([[newest, undefined]])
      expect(found.structuredContent.hits[0]!.snippet).toContain('52 euros')
      expect(found.structuredContent.replacedLeftOut).toBe(2)
      expect(found.content[0]!.text).toContain('2 replaced copies left out')
      expect(JSON.stringify(found)).not.toContain('40 euros')

      const all = await ask('search_knowledge', { project: at, query: 'willow allowance', includeReplaced: true })
      expect(all.structuredContent.hits.map((h) => h.fileId).at(0)).toBe(newest)
      expect(new Set(all.structuredContent.hits.map((h) => h.fileId))).toEqual(new Set([newest, middle, oldest]))
      expect(all.content[0]!.text).toContain(`An older copy: willow policy 2026 final.docx, file ${newest}, counts instead.`)
      expect(all.structuredContent.replacedLeftOut).toBeUndefined()

      const read = await ask('read_knowledge_file', { fileId: oldest })
      expect(read.structuredContent.replacedBy).toEqual({ id: newest, name: 'willow policy 2026 final.docx' })
      expect(read.content[0]!.text).toStartWith(`[trust: working]\n\n_This is an older copy: a person said that willow policy 2026 final.docx (file ${newest}) counts instead._`)
    } finally {
      await client.close()
    }
    // the snippets of a draft: SAG-01's jobs
    const snippets = createAgentKnowledgeSearch({ retriever: createPgKnowledgeRetriever(), enabled: () => true })
    const draft = await w.t.db.withOrg(A, (tx) => snippets(tx, { projectId: at, viewerId: P.editor.userId, specName: 'willow allowance', title: '', intro: '' }))
    expect(draft.used).toEqual([{ fileId: newest, version: 1 }])
  })

  test('a copy counts again once the file that replaced it cannot be found', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('aspen', at)
    expect(await decide(P.editor, newest, 'only_this', [oldest, middle])).toBe(204)
    await w.t.admin`update knowledge_files set status = 'refused' where id = ${newest}`
    expect((await file(P.viewer, oldest)).replacedBy).toBeNull()
    const older = (await search(P.viewer, at, 'aspen allowance')).filter((h) => h.fileId !== newest)
    expect(new Set(older.map((h) => h.fileId))).toEqual(new Set([oldest, middle]))
    // each file is found by more than one of its passages
    expect(older.filter((h) => h.replacedBy !== undefined)).toEqual([])
    expect(await decide(P.editor, newest, 'only_this', [oldest])).toBe('409 conflict not_found_by_search')
    await w.t.admin`update knowledge_files set status = 'ready' where id = ${newest}`
    expect((await file(P.viewer, oldest)).replacedBy.id).toBe(newest)
    expect((await w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/knowledge/${newest}`)).status).toBe(204)
    expect((await file(P.viewer, oldest)).replacedBy).toBeNull()
    expect(names(await list(P.viewer, at))).toEqual([['aspen policy 2025.docx', 'aspen policy 2024.docx']])
  })

  test('counts again on its own; the others stay replaced', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('beech', at)
    expect(await decide(P.editor, newest, 'only_this', [oldest, middle])).toBe(204)
    expect(await decide(P.editor, oldest, 'counts')).toBe(204)
    expect([(await file(P.viewer, oldest)).replacedBy, (await file(P.viewer, middle)).replacedBy?.id]).toEqual([null, newest])
    // it was there before the choice: nobody asks whether it is newer
    expect((await list(P.viewer, at)).groups[0]!.files.map((f) => f.joined)).toEqual([false, false, false])
    expect(await decide(P.editor, newest, 'undo')).toBe(204)
    expect((await file(P.viewer, middle)).replacedBy).toBeNull()
  })

  test('undo never makes a circle of files that replace each other', async () => {
    const at = await project()
    const [a, b] = await threeVersions('rowan', at)
    expect(await decide(P.editor, a, 'only_this', [b])).toBe(204)
    expect(await decide(P.editor, b, 'only_this', [a])).toBe(204)
    // what a partial undo could have left: `a` replaced by `b`, and `b` by `a` before that
    await w.t.admin`update knowledge_files set superseded_by = ${a}, superseded_at = now(), superseded_before = null where id = ${b}`
    await w.t.admin`update knowledge_files set superseded_before = ${b}, superseded_at = (select superseded_at from knowledge_files where id = ${b}), superseded_by = null where id = ${a}`
    await w.t.admin`update knowledge_files set superseded_before = ${a} where id = ${b}`
    expect(await decide(P.editor, a, 'undo')).toBe(204)
    expect([(await file(P.viewer, a)).replacedBy, (await file(P.viewer, b)).replacedBy]).toEqual([null, null])
  })

  test('a file that is found to be like it later asks whether it is newer', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('larch', at)
    expect(await decide(P.editor, newest, 'only_this', [oldest, middle])).toBe(204)
    const later = await add(at, 'larch policy 2027.docx', policy('larch', '60 euros'), 9)
    await run()
    let copies = await list(P.editor, at)
    expect(copies.open).toBe(1)
    expect(copies.groups[0]!.files.map((f) => [f.name, f.joined])).toEqual([
      ['larch policy 2026 final.docx', false],
      ['larch policy 2027.docx', true],
      ['larch policy 2025.docx', false],
      ['larch policy 2024.docx', false],
    ])
    // no: both count, and they are not shown together again, also after a new version
    expect(await decide(P.editor, later, 'this_too', [oldest, middle, newest])).toBe(204)
    await w.t.db.withOrg(A, (tx) => replaceChunks(tx, { fileId: later, version: 1, projectId: at, chunks: chunkMarkdown(policy('larch', '61 euros')) }))
    await run()
    expect(names(await list(P.editor, at))).toEqual([['larch policy 2026 final.docx', 'larch policy 2025.docx', 'larch policy 2024.docx']])
    expect(await decide(P.editor, later, 'ask_again', [oldest, middle, newest])).toBe(204)
    // yes: it replaces all of them
    copies = await list(P.editor, at)
    expect(copies.groups[0]!.files[1]).toMatchObject({ id: later, joined: true })
    expect(await decide(P.editor, later, 'only_this', [oldest, middle, newest])).toBe(204)
    expect(await list(P.editor, at)).toMatchObject({ open: 0, groups: [{ files: [{ id: later }, { replacedBy: { id: later } }, { replacedBy: { id: later } }, { replacedBy: { id: later } }] }] })
  })

  test('all of them count: the group is gone until somebody asks again', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('alder', at)
    expect(await decide(P.editor, newest, 'all', [oldest, middle])).toBe(204)
    expect((await list(P.editor, at)).groups).toEqual([])
    expect((await search(P.viewer, at, 'alder allowance')).every((h) => !h.replacedBy)).toBe(true)
    expect(await decide(P.editor, newest, 'ask_again', [oldest, middle])).toBe(204)
    expect((await list(P.editor, at)).total).toBe(1)
  })

  test('two people say so at the same moment, and one of them never opened the file: both are answered, and none ends as a deadlock', async () => {
    const at = await project()
    const files = await threeVersions('larch', at)
    const [oldest, middle, newest] = files
    await w.t.admin`update knowledge_files set only_opened_by = ${P.owner.userId} where project_id = ${at}`
    // as the first of the two does it: the lock of the organisation's knowledge, then the files
    let second: ReturnType<typeof decide> | undefined
    await w.t.db.withOrg(A, async (tx) => {
      await lockKnowledge(tx)
      second = decide(P.editor, newest, 'all', [oldest, middle])
      second.catch(() => {})
      for (let i = 0; ; i++) {
        const [row] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
        if (row.n > 0) break
        if (i > 400) throw new Error('the second did not wait for a lock')
        await Bun.sleep(25)
      }
      expect(await tx.named('test.lock_files')`select id from knowledge_files where org_id = ${A} and project_id = ${at} order by id for update`).toHaveLength(3)
    })
    expect(await second!).toBe(204)
    // it is noted all the same that somebody else was let to that file, and to that one only
    const opened = (await w.t.admin`select id from knowledge_files where project_id = ${at} and only_opened_by is null`) as Array<{ id: string }>
    expect(opened.map((f) => f.id)).toEqual([newest])
  })

  test('while a file is read again, whoever names it goes on, and whoever changes it waits; while it is removed, both wait', async () => {
    const at = await project()
    const file = await add(at, 'aspen policy 2026.docx', policy('aspen', '30 euros'))
    /** What another connection is told that does not want to wait: a row that refers to the file is stored, or the file is changed. */
    const others = async () => {
      const names = w.t.admin`select id from knowledge_files where id = ${file} for key share nowait`
      const changes = w.t.admin`select id from knowledge_files where id = ${file} for no key update nowait`
      return (await Promise.allSettled([names, changes])).map((r) => (r.status === 'fulfilled' ? 'goes on' : String((r.reason as { errno?: string }).errno)))
    }
    const during = async (work: (tx: OrgTx) => Promise<unknown>) => {
      let told: string[] = []
      const undo = new Error('undo')
      const done = w.t.db.withOrg(A, async (tx) => {
        await work(tx)
        told = await others()
        throw undo
      })
      await expect(done).rejects.toBe(undo)
      return told
    }
    expect(await during((tx) => rereadFile(tx, file))).toEqual(['goes on', '55P03'])
    expect(await during((tx) => removeFile(tx, { audit: { record: async () => {}, recordAll: async () => {} } }, { userId: P.admin.userId }, file, { reason: 'legal' }, new Date()))).toEqual(['55P03', '55P03'])
    expect(await others()).toEqual(['goes on', 'goes on'])
  })
})

describe('rights', () => {
  test("a project's list holds the organisation's files that are like its own, and never another project's", async () => {
    const [at, other] = [await project(), await project()]
    const mine = await add(at, 'hazel policy 2025.docx', policy('hazel', '20 euros'), 1)
    const everyones = await add(null, 'hazel policy 2026.docx', policy('hazel', '21 euros'), 2)
    const theirs = await add(other, 'hazel policy 2024.docx', policy('hazel', '22 euros'), 3)
    await run()
    expect(names(await list(P.editor, at))).toEqual([['hazel policy 2026.docx', 'hazel policy 2025.docx']])
    expect(names(await list(P.editor, other))).toEqual([['hazel policy 2024.docx', 'hazel policy 2026.docx']])
    // a member without a role on the project sees the organisation's own files, where nothing is alike
    expect(await list(P.member, null)).toMatchObject({ groups: [], total: 0, open: 0 })
    for (const who of [P.member, P.outsider]) expect((await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${at}/knowledge-copies`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${A}/knowledge-copies`)).status).toBe(404)

    // the organisation's file may count instead of a project's, never the other way round, and never across projects
    expect(await decide(P.owner, mine, 'only_this', [everyones])).toBe('409 conflict other_place')
    expect(await decide(P.owner, mine, 'only_this', [theirs])).toBe('409 conflict other_place')
    expect((await list(P.editor, at)).groups[0]!.files.map((f) => f.canReplace)).toEqual([false, true])
    expect(await decide(P.viewer, everyones, 'only_this', [mine])).toBe('403 forbidden')
    expect(await decide(P.member, everyones, 'only_this', [mine])).toBe('404 not_found')
    expect(await decide(P.outsider, everyones, 'only_this', [mine])).toBe('404 not_found')
    expect(await decide(P.editor, everyones, 'only_this', [mine])).toBe(204)
    expect(byFile(await search(P.viewer, at, 'hazel allowance'))).toEqual([[everyones, undefined], [mine, everyones]])
    // the other project's copy is as it was
    expect(byFile(await search(P.viewer, other, 'hazel allowance')).map(([, by]) => by)).toEqual([undefined, undefined])
    expect(await decide(P.viewer, everyones, 'undo')).toBe('403 forbidden')
    expect(await decide(P.viewer, mine, 'counts')).toBe('403 forbidden')
    expect(await decide(P.editor, everyones, 'undo')).toBe(204)
  })

  test('an Editor of the project decides about its files only: the pair of two files of the organisation stays', async () => {
    const at = await project()
    const mine = await add(at, 'juniper policy.docx', policy('juniper', '20 euros'), 1)
    const one = await add(null, 'juniper policy 2.docx', policy('juniper', '21 euros'), 2)
    const two = await add(null, 'juniper policy 3.docx', policy('juniper', '22 euros'), 3)
    await run()
    expect(await decide(P.editor, one, 'only_this', [two])).toBe('403 forbidden')
    expect(await decide(P.editor, mine, 'all', [one, two])).toBe(204)
    expect((await list(P.editor, at)).groups).toEqual([])
    expect((await list(P.admin, null)).groups.map((g) => g.files.map((f) => f.id))).toEqual([[two, one]])
    expect(await decide(P.viewer, one, 'all', [two])).toBe('403 forbidden')
  })

  test('refuses a file beside itself, unknown files, and an empty list', async () => {
    const at = await project()
    const [oldest, middle] = await threeVersions('sorrel', at)
    expect(await decide(P.editor, oldest, 'only_this', [oldest])).toBe('400 validation_failed')
    expect(await decide(P.editor, oldest, 'only_this', [])).toBe('400 validation_failed')
    expect(await decide(P.editor, oldest, 'only_this')).toBe('400 validation_failed')
    expect(await decide(P.editor, oldest, 'only_this', [middle, crypto.randomUUID()])).toBe('404 not_found')
    expect((await file(P.viewer, middle)).replacedBy).toBeNull()
  })

  test('the audit log has each decision and how many files, never a name', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('ginkgo', at)
    await decide(P.editor, newest, 'only_this', [oldest, middle])
    await decide(P.editor, newest, 'only_this', [oldest, middle])
    await decide(P.editor, newest, 'undo')
    await decide(P.editor, oldest, 'counts')
    const rows = await w.t.admin`select actor_id, details, target_id from audit_events where org_id = ${A} and action = 'specs.knowledge.copies_decided' and details->>'project_id' = ${at} order by id`
    expect(rows.map((r: { details: unknown }) => r.details)).toEqual([
      { project_id: at, decision: 'only_this', files: 2 },
      { project_id: at, decision: 'undo', files: 2 },
    ])
    expect(rows[0]).toMatchObject({ actor_id: P.editor.userId, target_id: newest })
    expect(JSON.stringify(rows)).not.toContain('ginkgo')
  })
})

describe('the kill switch specs.knowledge_copies', () => {
  test('off: nothing is compared, the routes answer 403, and every file is searched as before', async () => {
    const at = await project()
    const [oldest, middle, newest] = await threeVersions('acacia', at)
    expect(await decide(P.editor, newest, 'only_this', [oldest, middle])).toBe(204)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_copies', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    try {
      const later = await add(at, 'acacia policy 2027.docx', policy('acacia', '60 euros'))
      expect(await run()).toEqual({ files: 0, pairs: 0 })
      const res = await off.call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${at}/knowledge-copies`)
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      const hits = (await off.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${at}/knowledge/search?q=acacia+allowance`)).body.hits as KnowledgeHit[]
      expect(new Set(hits.map((h) => h.fileId))).toEqual(new Set([oldest, middle, newest, later]))
      expect(hits.every((h) => !h.replacedBy)).toBe(true)
      expect((await off.call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${oldest}`)).body.file.replacedBy).toBeNull()
    } finally {
      flags.stop()
      useCopiesSwitch(() => true)
    }
    await run()
    expect((await list(P.editor, at)).groups[0]!.total).toBe(4)
    expect((await file(P.viewer, oldest)).replacedBy.id).toBe(newest)
  })
})

describe('many files', () => {
  test('a new file is compared with 10,000 others in under a second, also when all of them share a template', async () => {
    const at = await project()
    const first = await add(at, 'catalpa policy.docx', policy('catalpa', '1 euro'))
    await run()
    // 9,000 files of other texts, and 1,000 that agree with the new one in about 30 of 100
    await w.t.admin.begin(async (sql) => {
      await sql`create temp table many on commit drop as select gen_random_uuid() as id, n from generate_series(1, 10000) as n`
      await sql`
        insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, compared_version)
        select id, ${A}, ${at}, 'file ' || n || '.txt', 'file', 1, 'ready', ${P.owner.userId}, 1 from many`
      await sql`
        insert into knowledge_fingerprints (file_id, org_id, version, hashes, bands)
        select m.id, ${A}, 1,
          (select array_agg(case when m.n <= 1000 and i <= 40 then p.hashes[i] else (random() * 2000000000)::int end order by i) from generate_series(1, 128) as i),
          (select array_agg(case when m.n <= 1000 and i <= 20 then p.bands[i] else (random() * 2000000000)::int end order by i) from generate_series(1, 64) as i)
        from many m, knowledge_fingerprints p where p.file_id = ${first}`
    })
    await w.t.admin.unsafe('analyze knowledge_fingerprints; analyze knowledge_files')
    const later = await add(at, 'catalpa policy 2.docx', policy('catalpa', '2 euros'))
    const started = performance.now()
    expect(await compareFile(w.t.db, A, later)).toBe(1)
    const took = performance.now() - started
    expect(took).toBeLessThan(1000)
    const listed = performance.now()
    expect(names(await list(P.viewer, at))).toHaveLength(1)
    expect(performance.now() - listed).toBeLessThan(1000)
  })
})

async function mcp(who: Person): Promise<Client> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'reg-2-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  return client
}
