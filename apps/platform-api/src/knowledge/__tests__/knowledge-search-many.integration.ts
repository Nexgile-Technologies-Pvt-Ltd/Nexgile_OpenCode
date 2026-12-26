/**
 * SRC-3.2 (#899) against PostgreSQL: the search by words where a person may read more passages than are ranked (migration
 * 0230_knowledge_search_many, `knowledge_search_passages`). An organisation with 12,000 passages, in which `ledger` is everywhere,
 * and `harbour` and `meadow` in every other one, beside an organisation with three. How long a search takes over a million passages is
 * measured by scripts/knowledge-bench.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createPgKnowledgeRetriever } from '../retrieve.ts'

let w: OrgsWorld
let c: TwoOrgContext
let owner = ''

/** A file with these passages, in the order of the files' making. */
async function aFile(orgId: string, name: string, passages: string[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) values (${id}, ${orgId}, null, ${name}, 'file', 1, 'ready', ${owner})`
  await w.t.admin`
    insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
    select ${orgId}, ${id}, 1, null, o - 1, array['Section ' || o], 'Section ' || o, t from unnest(array(select jsonb_array_elements_text(${JSON.stringify(passages)}::text::jsonb))) with ordinality as p(t, o)`
  return id
}

/** 600 files of 20 passages, older than every other file: `ledger` in all, `harbour` in the even ones, `meadow` in the odd ones. */
async function aLibrary(orgId: string): Promise<void> {
  await w.t.admin`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
    select ('00000000' || substr(gen_random_uuid()::text, 9))::uuid, ${orgId}, null, 'library-' || n || '.md', 'file', 1, 'ready', ${owner} from generate_series(1, 600) as n`
  await w.t.admin`
    insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
    select ${orgId}, f.id, 1, null, o, array['Part ' || o], 'Part ' || o, 'The ledger of this page names ' || case when o % 2 = 0 then 'a harbour' else 'a meadow' end || ' and entry e' || md5(f.id::text || o)
    from knowledge_files f, generate_series(0, 19) as o where f.org_id = ${orgId} and f.name like 'library-%'`
}

const names = async (orgId: string, query: string, over: { match?: 'all' | 'any'; preferFileIds?: string[]; limit?: number } = {}) => {
  const viewerId = orgId === c.orgA.id ? c.members.A.viewer.userId : c.members.B.owner.userId
  return (await w.t.db.withOrg(orgId, (tx) => createPgKnowledgeRetriever().search(tx, { viewerId, query, ...over }), { userId: viewerId })).map((h) => h.name)
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'many')
  owner = c.members.A.owner.userId
  await aFile(c.orgA.id, 'first.md', ['The harbour ledger, page by page.', ...Array.from({ length: 5 }, (_, i) => `Filler ${i}`)])
  await aLibrary(c.orgA.id)
}, 120_000)
afterAll(() => w.close())

describe('more passages than are ranked', () => {
  let deep = ''
  beforeAll(async () => {
    // made last, and what it says stands at its end: neither the place in the table nor the start of the file helps
    deep = await aFile(c.orgA.id, 'deep.md', [...Array.from({ length: 30 }, (_, i) => `Nothing of note on sheet ${i}.`), 'The ledger names a quokka, and the quokka names a ledger.', 'A harbour, and no more.', 'The meadow of the harbour, the harbour of the meadow.'])
    await w.t.admin`analyze knowledge_chunks`
  }, 60_000)

  test('one of several words: the passages with the rarest words are found among thousands with the common ones', async () => {
    expect((await names(c.orgA.id, 'ledger harbour meadow quokka', { match: 'any' })).slice(0, 2)).toEqual(['deep.md', 'deep.md'])
    expect(await names(c.orgA.id, 'quokka', { match: 'any' })).toEqual(['deep.md'])
    // `or`, as people type it
    expect((await names(c.orgA.id, 'ledger or quokka'))[0]).toBe('deep.md')
  })

  test('two common words that only one passage has together: it is found, and the page is full with those that have one', async () => {
    const hits = await names(c.orgA.id, 'harbour meadow', { match: 'any', limit: 20 })
    expect(hits[0]).toBe('deep.md')
    expect(hits).toHaveLength(20)
    expect(await names(c.orgA.id, 'harbour meadow')).toEqual(['deep.md'])
  })

  test('passages with the same score: the word that the fewest of them have decides, and the oldest file after that (#1712)', async () => {
    // one word each, once: `heron` in two files, `quarry` in one, the others in thousands of passages
    await aFile(c.orgA.id, 'heron-1.md', ['Harbour one.', 'Harbour two.', 'Harbour three.', 'A heron, after three passages of its file with a word that is everywhere.'])
    await aFile(c.orgA.id, 'heron-2.md', ['Only a heron.'])
    await aFile(c.orgA.id, 'quarry.md', ['Only a quarry.'])
    await w.t.admin`analyze knowledge_chunks`
    const hits = await w.t.db.withOrg(c.orgA.id, (tx) => createPgKnowledgeRetriever().search(tx, { viewerId: owner, query: 'harbour meadow heron quarry', match: 'any', limit: 20 }), { userId: owner })
    // deep.md has two of the words in one passage
    expect(hits.slice(0, 4).map((h) => [h.name, h.snippet.slice(0, 12)])).toEqual([['deep.md', 'The meadow o'], ['quarry.md', 'Only a quarr'], ['heron-1.md', 'A heron, aft'], ['heron-2.md', 'Only a heron']])
    expect(hits).toHaveLength(20)
    expect(hits.slice(4).every((h) => h.name.startsWith('library-'))).toBe(true)
    // the same again, and on a short page
    expect(await names(c.orgA.id, 'quarry heron meadow harbour', { match: 'any', limit: 3 })).toEqual(['deep.md', 'quarry.md', 'heron-1.md'])
  })

  test('a word that is everywhere: a full page of hits, from the start of the files', async () => {
    const hits = await w.t.db.withOrg(c.orgA.id, (tx) => createPgKnowledgeRetriever().search(tx, { viewerId: owner, query: 'ledger', limit: 20 }), { userId: owner })
    expect(hits).toHaveLength(20)
    // 12,002 passages have it; those that are ranked are the first 17 of each file
    const [row] = (await w.t.admin.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${c.orgA.id}, true)`
      return tx`select count(*)::int as n, max(ordinal)::int as last from knowledge_search_passages(null, 'ledger'::tsquery, false, true, null, '{}', null, null)`
    })) as Array<{ n: number; last: number }>
    expect(row).toEqual({ n: 10_000, last: 16 })
  })

  test('a file that is named is searched in full, also when it has only one of the words', async () => {
    expect((await names(c.orgA.id, 'ledger harbour sheet', { match: 'any', preferFileIds: [deep] })).slice(0, 2)).toEqual(['deep.md', 'deep.md'])
    expect((await names(c.orgA.id, 'ledger', { preferFileIds: [deep] }))[0]).toBe('deep.md')
  })

  test('without statistics everything is still found', async () => {
    await w.t.admin.begin(async (tx) => {
      await tx`delete from pg_statistic where starelid = 'knowledge_chunks'::regclass`
      await tx`select set_config('app.org_id', ${c.orgA.id}, true)`
      const rows = (await tx`select name from knowledge_search_languages('ledger | harbour | meadow | quokka', null, null, true, null, '{}', 2, 8)`) as Array<{ name: string }>
      expect(rows.map((r) => r.name)).toContain('deep.md')
      throw new Error('undo')
    }).catch((err: Error) => {
      if (err.message !== 'undo') throw err
    })
  })
})

describe('an organisation with few passages beside it', () => {
  test('every match is ranked: its hits and their scores are those of the first search (migration 0072), however common the words are elsewhere', async () => {
    const B = c.orgB.id
    await aFile(B, 'mine.md', ['Our ledger.', 'Our harbour and our meadow.', 'A ledger of the harbour, the harbour ledger.'])
    for (const query of ['ledger', 'ledger & harbour', 'ledger | harbour | meadow', 'meadow | quokka']) {
      const [before, after] = await w.t.admin.begin(async (tx) => {
        await tx`select set_config('app.org_id', ${B}, true)`
        return [
          [...(await tx`select * from knowledge_search(${query}::tsquery, true, null, '{}', 2, 8)`)],
          [...(await tx`select * from knowledge_search_languages(${query}::tsquery, null, null, true, null, '{}', 2, 8)`)],
        ]
      })
      expect(after).toEqual(before!)
      expect(after!.length).toBeGreaterThan(0)
    }
    expect(await names(B, 'quokka')).toEqual([])
  })

  test('nobody asks the inner functions directly', async () => {
    const rows = (await w.t.admin`
      select p.proname as name, has_function_privilege('nexgile_app', p.oid, 'execute') as app, has_function_privilege('nexgile_system', p.oid, 'execute') as system, p.prosecdef as definer
      from pg_proc p where p.proname in ('knowledge_search_passages', 'search_rows_expected') order by 1`) as unknown[]
    expect([...rows]).toEqual(['knowledge_search_passages', 'search_rows_expected'].map((name) => ({ name, app: false, system: false, definer: false })))
  })
})

describe('files that another one replaces (REG-2)', () => {
  let older = ''
  beforeAll(async () => {
    const newer = await aFile(c.orgA.id, 'terms-2.md', ['The ledger of terms names a wombat, second edition.'])
    older = await aFile(c.orgA.id, 'terms-1.md', ['The ledger of terms names a wombat, first edition, and a wombat, and a numbat.'])
    await w.t.admin`update knowledge_files set superseded_by = ${newer}, superseded_at = now() where id = ${older}`
  })

  test('a person finds them after all the others, with the one that counts; a file that is named first stays behind it too', async () => {
    const hits = await w.t.db.withOrg(c.orgA.id, (tx) => createPgKnowledgeRetriever().search(tx, { viewerId: owner, query: 'wombat harbour meadow', match: 'any', limit: 20 }), { userId: owner })
    expect(hits.map((h) => h.name)).toContain('terms-2.md')
    expect(hits.map((h) => h.name)).not.toContain('terms-1.md')
    expect(await names(c.orgA.id, 'wombat', { match: 'any' })).toEqual(['terms-2.md', 'terms-1.md'])
    // the word that only the replaced file has, beside words that are in thousands of passages
    const alone = await w.t.db.withOrg(c.orgA.id, (tx) => createPgKnowledgeRetriever().search(tx, { viewerId: owner, query: 'numbat' }), { userId: owner })
    expect(alone.map((h) => [h.name, h.replacedBy?.name])).toEqual([['terms-1.md', 'terms-2.md']])
    expect(await names(c.orgA.id, 'wombat', { match: 'any', preferFileIds: [older] })).toEqual(['terms-2.md', 'terms-1.md'])
  })

  test('an agent gets the files that count alone, and hears how many were left out', async () => {
    const asked = await w.t.db.withOrg(c.orgA.id, (tx) => createPgKnowledgeRetriever().searchCounting(tx, { viewerId: owner, query: 'wombat ledger', match: 'any', limit: 20 }), { userId: owner })
    expect(asked.leftOut).toEqual({ replaced: 1, withdrawn: 0 })
    expect(asked.hits[0]!.name).toBe('terms-2.md')
    expect(asked.hits).toHaveLength(20)
    expect(asked.hits.map((h) => h.name)).not.toContain('terms-1.md')
  })
})
