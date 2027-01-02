/**
 * SRC-6.3 (#909): who may read a copied file is asked at its source, against PostgreSQL (../readers/, migrations of #909):
 *
 * - The permissions come with the copy, and no moment lets anybody in before. They are asked again before an answer when they
 *   are older than 60 minutes (a file by itself: a minute), for two seconds at most, and once a day for every file.
 * - A source that does not answer, one file that fails, a group that is known, a run that was lost, a switch that is off.
 *
 * The document system is the one in memory (memory-connector.ts). ./knowledge-source-readers-http.integration.ts goes from a
 * made-up Microsoft and Confluence to a person, and ./knowledge-access.integration.ts through every route and every tool.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import type { ApiError } from '../../http/errors.ts'
import { knowledgeFileScope, readableKnowledgeFiles } from '../authz.ts'
import { ConnectorError } from '../connectors/connector.ts'
import { READERS_JOB } from '../queue.ts'
import { startDueReadings } from '../readers/daily.ts'
import { CHECKED_FILES_MAX } from '../readers/fresh.ts'
import { readSoon } from '../readers/reading.ts'
import { createPgKnowledgeRetriever } from '../retrieve.ts'
import { find } from '../tree/place.ts'
import { placeTree } from '../tree/store.ts'
import { app, asked, by, closed, convert, copied, doc, dueIn, finds, groupsRead, jobs, kept, later, listed, m, makeDue, newSourceSystem, only, opens, org, readersDeps, reads, run, says, switches, team, them } from './source-readers-world.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, B, clearSources, connected, connection, depsWith, files, items, log, now, openSyncWorld, P, project, start, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(async () => {
  await openSyncWorld('source-readers')
}, 120_000)
afterAll(async () => {
  await w?.close()
})

beforeEach(() => newSourceSystem())

/** This transaction, in which somebody else's answer has asked the source by the time that it looks how old a file's readers are. */
function meanwhile(tx: OrgTx, other: () => Promise<unknown>): OrgTx {
  let once: Promise<unknown> | null = null
  const named = ((name: string) => {
    const query = tx.named(name)
    return name === 'knowledge.readers.to_check' ? async (...args: Parameters<typeof query>) => (await (once ??= other()), query(...args)) : query
  }) as OrgTx['named']
  return Object.create(tx, { named: { value: named } }) as OrgTx
}

// ── with the copy ────────────────────────────────────────────────────────────

describe('the permissions come with the copy', () => {
  test('a file is read by who may open it there, from its first moment', async () => {
    m.put(doc('pay'), doc('plan'))
    const seen: unknown[] = []
    m.who = async ({ externalId }) => {
      // its bytes are here, and nobody is told that there is such a file, not even who may see all
      seen.push((await w.t.admin`select name from knowledge_files where org_id = ${A} and name = ${`${externalId}.md`} and status <> 'deleted'`).length)
      return externalId === 'pay' ? only(them('editor')) : only(them('editor'), them('viewer'))
    }
    const { sourceId, ids } = await copied()
    expect(seen).toEqual([0, 0])
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 0], plan: ['mirrored', null, 0] })
    expect((await finds(P.editor)).names).toEqual(['pay.md', 'plan.md'])
    expect((await finds(P.viewer)).names).toEqual(['plan.md'])
    expect((await finds(P.owner)).names).toEqual([])
    expect([await opens(P.viewer, ids.pay!), await opens(P.editor, ids.pay!), await opens(P.owner, ids.pay!)]).toEqual([404, 200, 404])
    // what was read a moment ago is not asked again for an answer
    expect(asked()).toEqual([])
  })

  test('every write of a new file leaves it closed or with its readers: there is no transaction in between', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const states: string[] = []
    const db = new Proxy(w.t.db, {
      get(target, key, self) {
        if (key !== 'withOrg') return Reflect.get(target, key, self)
        return async (...args: Parameters<typeof target.withOrg>) => {
          const out = await target.withOrg(...args)
          for (const f of (await w.t.admin`select access_state as state, readers_id is not null as listed from knowledge_files where org_id = ${A} and name = 'pay.md' and status <> 'deleted'`) as Array<{ state: string; listed: boolean }>) states.push(`${f.state} ${f.listed}`)
          return out
        }
      },
    })
    const id = await connected({ readersRule: 'source', connectionId: await connection() })
    await sync(id, { deps: depsWith([m]), db })
    expect(states.length).toBeGreaterThan(0)
    expect(new Set(states)).toEqual(new Set(['mirrored true']))
  })

  test('a source that has no permissions to tell, or does not tell them, leaves the copy closed with the reason', async () => {
    m.put(doc('pay'), doc('plan'), doc('wall'))
    const none = await copied()
    expect(new Set(Object.values(await kept(none.sourceId)).map(([state, reason]) => `${state} ${reason}`))).toEqual(new Set(['unknown no_right']))
    await clearSources()
    says({ pay: only(them('editor')), plan: { reason: 'own_permissions' } })
    const { sourceId } = await copied()
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 0], plan: ['unknown', 'own_permissions', 0], wall: ['unknown', 'not_found', 0] })
    expect((await finds(P.editor)).names).toEqual(['pay.md'])
    expect(await closed(sourceId)).toEqual({ 'plan.md': 'own_permissions', 'wall.md': 'not_found' })
  })

  test('a source that cannot say it now: the copy stays closed, and the reading that the end of the sync makes due opens it', async () => {
    m.put(doc('pay'))
    m.who = () => Promise.reject(new ConnectorError('unavailable'))
    const { sourceId } = await copied()
    expect(await kept(sourceId)).toEqual({ pay: ['unknown', 'not_read_yet', null] })
    expect(await dueIn(sourceId)).toBe(0)
    says({ pay: only(them('viewer')) })
    expect(await reads()).toEqual(['done'])
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 0] })
    expect((await finds(P.viewer)).names).toEqual(['pay.md'])
  })

  test('a source that asks for time, or takes us no more: the original comes later, never without its readers', async () => {
    m.put(doc('pay'))
    let times = 0
    m.who = () => {
      if (++times === 1) throw new ConnectorError('throttled', { retryAfter: '30' })
      return only(them('viewer'))
    }
    const { sourceId } = await copied()
    expect(times).toBe(2)
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 0] })
    m.put(doc('late'))
    m.who = () => Promise.reject(new ConnectorError('unauthorized'))
    await start(sourceId)
    const { run } = await sync(sourceId, { deps: depsWith([m]) }).catch(() => ({ run: null }))
    expect(run?.state).not.toBe('done')
    expect((await files(sourceId)).map((f) => f.external_id)).toEqual(['pay'])
    expect((await items(sourceId)).find((i) => i.external_id === 'late')?.state).not.toBe('added')
  })

  test('a changed file is asked about again, and has its new readers with its new words', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('editor'), them('viewer')) })
    const { sourceId, ids } = await copied()
    m.change('pay', { text: '# pay\n\nThe secret kingfisher bonus.' })
    says({ pay: only(them('editor')) })
    await copied(sourceId)
    expect([await opens(P.editor, ids.pay!), await opens(P.viewer, ids.pay!)]).toEqual([200, 404])
    // not known now: the old readers stay, and are asked for before anybody is shown the new words
    m.change('pay', { text: '# pay\n\nThe next kingfisher bonus.' })
    m.who = () => Promise.reject(new ConnectorError('unavailable'))
    await copied(sourceId)
    expect(await finds(P.editor)).toMatchObject({ names: [], notChecked: [expect.any(String)] })
    expect(await opens(P.editor, ids.pay!)).toBe(503)
    expect(await opens(P.viewer, ids.pay!)).toBe(404)
  })

  test('a file that was only moved there may have other readers: it is asked about before the next answer', async () => {
    m.put(doc('pay', { folders: ['Open'] }))
    says({ pay: only(them('editor'), them('viewer')) })
    const { sourceId, ids } = await copied()
    m.change('pay', { folders: ['Closed'], version: 'v1' })
    says({ pay: only(them('editor')) })
    await copied(sourceId)
    expect([await opens(P.viewer, ids.pay!), await opens(P.editor, ids.pay!)]).toEqual([404, 200])
  })
})

// ── before an answer ─────────────────────────────────────────────────────────

describe('before an answer', () => {
  test('a right that was lost there counts within the hour in what is shown again, and at the next answer after it', async () => {
    m.put(doc('pay'), doc('plan'))
    says({ pay: only(them('editor'), them('viewer')), plan: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    says({ pay: only(them('editor')), plan: only(them('viewer')) })
    await later(sourceId, 58)
    expect((await finds(P.viewer)).names).toEqual(['pay.md', 'plan.md'])
    expect(asked()).toEqual([])
    await later(sourceId, 3)
    expect(await finds(P.viewer)).toEqual({ names: ['plan.md'], notChecked: [] })
    expect(asked()).toEqual(['pay', 'plan'])
    expect([await opens(P.viewer, ids.pay!), await opens(P.editor, ids.pay!)]).toEqual([404, 200])
    // one check is for all that come after it
    expect(asked()).toEqual(['pay', 'plan'])
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 0], plan: ['mirrored', null, 0] })
  })

  test('one file is asked about by itself, whichever way it is opened', async () => {
    m.put(doc('pay'), doc('plan'))
    says({ pay: only(them('viewer')), plan: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    for (const path of ['', '/text', '/pictures', '/quotes', '/versions/1/download']) {
      await later(sourceId, 61)
      m.forget()
      const res = await app.call(P.viewer, 'GET', `${org()}/knowledge/${ids.pay}${path}`)
      expect([path, res.status < 400, asked()]).toEqual([path, true, ['pay']])
    }
    says({ pay: only(them('editor')) })
    for (const path of ['', '/text', '/pictures', '/pages', '/quotes', '/versions/1/download', '/versions/1/preview']) {
      await later(sourceId, 61)
      expect([path, (await app.call(P.viewer, 'GET', `${org()}/knowledge/${ids.pay}${path}`)).status]).toEqual([path, 404])
    }
  })

  test('who may not read the file anyway never makes us ask', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    await later(sourceId, 61)
    for (const person of [P.editor, P.owner, P.admin]) expect([await opens(person, ids.pay!), (await finds(person)).names]).toEqual([404, []])
    expect((await app.call(P.outsider, 'GET', `${org(B)}/knowledge/${ids.pay}`)).status).toBe(404)
    expect((await app.call(P.outsider, 'GET', `${org()}/knowledge/${ids.pay}`)).status).toBeGreaterThanOrEqual(403)
    expect((await app.call(null, 'GET', `${org()}/knowledge/${ids.pay}`)).status).toBe(401)
    expect(asked()).toEqual([])
  })

  // SWI-4 (#2274)
  test('a file by itself is asked about when that is a minute old: a right that was taken away does not open it, nor what a group had', async () => {
    m.put(doc('pay'), doc('plan'))
    m.groups.set('HR', [them('viewer')])
    says({ pay: only(them('editor'), them('viewer')), plan: only(them('editor'), team('HR')) })
    const { sourceId, ids } = await copied()
    // it was read with the copy
    expect([await opens(P.viewer, ids.pay!), asked()]).toEqual([200, []])
    await later(sourceId, 2)
    says({ pay: only(them('editor')), plan: only(them('editor'), team('HR')) })
    m.groups.set('HR', [])
    expect((await finds(P.viewer)).names).toEqual(['pay.md', 'plan.md'])
    expect(asked()).toEqual([])
    expect([await opens(P.viewer, ids.pay!), await opens(P.viewer, ids.plan!), asked(), groupsRead()]).toEqual([404, 404, ['pay', 'plan'], ['HR']])
    // and with that the search knows it too
    expect((await finds(P.viewer)).names).toEqual([])
    m.forget()
    expect([await opens(P.editor, ids.pay!), await opens(P.editor, ids.plan!), asked()]).toEqual([200, 200, []])
  })

  test('the same document in two sources: each copy has the readers of its own place', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('editor')) })
    const closed = await copied()
    const open = new MemoryConnector('memory')
    open.put(doc('pay'))
    const other = await connected({ readersRule: 'everyone', connectionId: await connection() })
    await sync(other, { deps: depsWith([open]) })
    await convert()
    const [copy] = await files(other)
    expect([await opens(P.editor, closed.ids.pay!), await opens(P.editor, copy!.id)]).toEqual([200, 200])
    expect([await opens(P.viewer, closed.ids.pay!), await opens(P.viewer, copy!.id)]).toEqual([404, 200])
    expect([(await finds(P.editor)).names.length, (await finds(P.viewer)).names]).toEqual([2, [copy!.name]])
    // the one goes there, the other stays
    m.remove('pay')
    await sync(closed.sourceId, { deps: depsWith([m]) })
    expect(await opens(P.viewer, copy!.id)).toBe(200)
  })

  test('a file by itself whose source is away or slow opens as of the last hour, and nothing is made older by it', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    await later(sourceId, 2)
    m.who = () => Promise.reject(new ConnectorError('unavailable'))
    expect([await opens(P.viewer, ids.pay!), await opens(P.editor, ids.pay!), await kept(sourceId)]).toEqual([200, 404, { pay: ['mirrored', null, 2] }])
    m.who = (_file, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ConnectorError('unavailable')), { once: true }))
    const began = performance.now()
    expect([await opens(P.viewer, ids.pay!), await opens(P.viewer, ids.pay!), await kept(sourceId)]).toEqual([200, 200, { pay: ['mirrored', null, 2] }])
    // both share one wait
    expect(performance.now() - began).toBeLessThan(3_500)
    await later(sourceId, 61)
    expect(await opens(P.viewer, ids.pay!)).toBe(503)
  })

  test('a source that does not answer in two seconds: its file is left out and named, the others are there, and nobody waits for it twice', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const slow = await copied()
    const quick = new MemoryConnector('memory')
    // a source with files that everyone reads is beside it
    quick.put(doc('open'))
    const other = await connected({ readersRule: 'everyone', connectionId: await connection() })
    await sync(other, { deps: depsWith([quick]) })
    await convert()
    await later(slow.sourceId, 61)
    m.who = (_file, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ConnectorError('unavailable')), { once: true }))
    let began = performance.now()
    expect(await finds(P.viewer)).toEqual({ names: ['open.md'], notChecked: [slow.name] })
    const waited = performance.now() - began
    expect(waited).toBeGreaterThan(1_900)
    expect(waited).toBeLessThan(4_000)

    began = performance.now()
    const refused = await app.call(P.viewer, 'GET', `${org()}/knowledge/${slow.ids.pay}`)
    expect(performance.now() - began).toBeLessThan(1_500)
    expect(refused.status).toBe(503)
    expect(refused.body.error ?? refused.body).toMatchObject({ code: 'unavailable', details: { reason: 'readers_not_checked', source: slow.name } })
    expect(refused.headers.get('retry-after')).toBe('30')
    // lists show names, and follow the daily reading
    expect(await listed(P.viewer)).toEqual(['open.md', 'pay.md'])

    // it is read as soon as the source answers, and the next question needs no wait
    says({ pay: only(them('viewer')) })
    expect(await dueIn(slow.sourceId)).toBeLessThanOrEqual(0)
    expect(await reads()).toEqual(['done'])
    began = performance.now()
    expect(await finds(P.viewer)).toEqual({ names: ['open.md', 'pay.md'], notChecked: [] })
    expect(performance.now() - began).toBeLessThan(1_500)
  }, 60_000)

  test('a source that never even notices that nobody waits: the answer comes all the same', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, name } = await copied()
    await later(sourceId, 61)
    let end = () => {}
    m.who = () => new Promise((resolve) => (end = () => resolve(only(them('editor')))))
    const began = performance.now()
    expect(await finds(P.viewer)).toEqual({ names: [], notChecked: [name] })
    expect(performance.now() - began).toBeLessThan(4_000)
    end()
  })

  test('one source that answers and one that does not: each file by its own', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const first = await copied()
    m.put(doc('plan'))
    says({ pay: only(them('viewer')), plan: only(them('viewer')) })
    const second = await copied()
    await later(first.sourceId, 61)
    await later(second.sourceId, 61)
    m.who = ({ externalId }) => {
      if (externalId === 'plan') throw new ConnectorError('unavailable')
      return only(them('viewer'))
    }
    const found = await finds(P.viewer)
    expect(found.names.filter((name) => name.startsWith('plan'))).toEqual([])
    expect(found.names.filter((name) => name.startsWith('pay'))).toHaveLength(2)
    expect(found.notChecked).toEqual([second.name])
  })

  test('about 20 files for one answer: the rest is named, read soon, and there for the next one', async () => {
    const all = Array.from({ length: CHECKED_FILES_MAX + 5 }, (_, i) => `rule-${String(i).padStart(2, '0')}`)
    m.put(...all.map((id) => doc(id)))
    m.who = () => only(them('viewer'))
    const { sourceId, ids } = await copied(undefined, { many: true })
    await later(sourceId, 61)
    // what names many files, as a document's sources do, asks about them together
    const readable = () => app.deps.db.withOrg(A, (tx) => readableKnowledgeFiles(tx, P.viewer.userId, Object.values(ids)), { files: by(P.viewer) })
    expect((await readable()).size).toBe(CHECKED_FILES_MAX)
    expect(asked()).toHaveLength(CHECKED_FILES_MAX)
    expect(await dueIn(sourceId)).toBeLessThanOrEqual(0)
    expect(await reads()).toEqual(['done'])
    expect(asked()).toHaveLength(all.length)
    expect((await readable()).size).toBe(all.length)
  })

  test('two people at the same time, and what one of them loses meanwhile', async () => {
    m.put(doc('pay'), doc('plan'))
    says({ pay: only(them('editor'), them('viewer')), plan: only(them('editor'), them('viewer')) })
    const { sourceId } = await copied()
    await later(sourceId, 61)
    says({ pay: only(them('editor')), plan: only(them('editor'), them('viewer')) })
    const [a, b, c] = await Promise.all([finds(P.editor), finds(P.viewer), finds(P.viewer)])
    expect([a!.names, b!.names, c!.names]).toEqual([['pay.md', 'plan.md'], ['plan.md'], ['plan.md']])
  })

  test('a file that the source takes away between the look at its readers and the look at their age: by no way is it shown once more', async () => {
    m.put(doc('pay'), doc('plan'))
    const both = only(them('editor'), them('viewer'))
    says({ pay: both, plan: both })
    const { sourceId, ids } = await copied()
    const files = Object.entries(ids)
    const ways: Record<string, (tx: OrgTx) => Promise<string[]>> = {
      search: async (tx) => (await createPgKnowledgeRetriever().answer(tx, { viewerId: P.viewer.userId, projectId: project, query: 'kingfisher', limit: 20 })).hits.map(({ name }) => name),
      'a list that names files': async (tx) => [...(await readableKnowledgeFiles(tx, P.viewer.userId, Object.values(ids))).values()].map(({ name }) => name),
      'the file itself': async (tx) => (await Array.fromAsync(files, async ([name, id]) => ((await knowledgeFileScope(tx, P.viewer.userId, id)) ? [`${name}.md`] : []))).flat(),
      'its place in the tree': async (tx) => {
        const tree = await placeTree(tx, project)
        return (await Array.fromAsync(files, ([name, id]) => find(tx, project, tree, { fileId: id }, { lock: false }).then(() => [`${name}.md`], (err: ApiError) => (expect(err.code).toBe('not_found'), [])))).flat()
      },
    }
    for (const [way, look] of Object.entries(ways)) {
      says({ pay: both, plan: both })
      await later(sourceId, 61)
      await finds(P.editor)
      expect((await finds(P.viewer)).names).toEqual(['pay.md', 'plan.md'])
      await later(sourceId, 61)
      says({ pay: only(them('editor')), plan: both })
      const names = await w.t.db.withOrg(A, (tx) => look(meanwhile(tx, () => finds(P.editor))), { files: by(P.viewer) })
      expect({ way, names: names.sort() }).toEqual({ way, names: ['plan.md'] })
    }
  })

  test('the connection of who asks is free while the source is asked', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId } = await copied()
    await later(sourceId, 61)
    const open: number[] = []
    m.who = async () => {
      const [row] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'`) as Array<{ n: number }>
      open.push(row!.n)
      return only(them('viewer'))
    }
    expect((await finds(P.viewer)).names).toEqual(['pay.md'])
    expect(open).toEqual([0])
  })

  test('a job of ours that names no way to ask leaves the file out', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    const readable = () => w.t.db.withOrg(A, (tx) => readableKnowledgeFiles(tx, P.viewer.userId, [ids.pay!]), { files: by(P.viewer) })
    expect((await readable()).size).toBe(1)
    await later(sourceId, 61)
    expect((await readable()).size).toBe(0)
    expect(asked()).toEqual([])
  })

  test('files of a rule that an Admin chose are never asked about', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    await later(sourceId, 61)
    expect((await app.call(P.admin, 'PUT', `${org()}/knowledge-sources/${sourceId}/readers`, { rule: 'people', people: [P.editor.userId] })).status).toBe(200)
    expect([await opens(P.editor, ids.pay!), await opens(P.viewer, ids.pay!)]).toEqual([200, 404])
    expect(await reads()).toEqual([])
    expect(asked()).toEqual([])
    expect(await dueIn(sourceId)).toBeNull()
  })

  test('the Admin who chose another rule while the source was asked wins', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    await later(sourceId, 61)
    m.who = async () => {
      expect((await app.call(P.admin, 'PUT', `${org()}/knowledge-sources/${sourceId}/readers`, { rule: 'people', people: [P.editor.userId] })).status).toBe(200)
      return only(them('viewer'))
    }
    expect((await finds(P.viewer)).names).toEqual([])
    expect([await opens(P.editor, ids.pay!), await opens(P.viewer, ids.pay!)]).toEqual([200, 404])
  })
})

// ── groups and what is attached ──────────────────────────────────────────────

describe('groups', () => {
  test('who left a group, also one in another group, has lost all its files with the next answer after the hour; a group is read once for all of them', async () => {
    m.put(doc('pay'), doc('plan'), doc('own'))
    m.groups.set('HR', [team('Payroll'), them('editor')])
    m.groups.set('Payroll', [them('viewer')])
    says({ pay: only(team('HR')), plan: only(team('Payroll')), own: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    expect((await finds(P.viewer)).names).toEqual(['own.md', 'pay.md', 'plan.md'])
    m.groups.set('Payroll', [])
    await later(sourceId, 61)
    expect((await finds(P.viewer)).names).toEqual(['own.md'])
    expect(groupsRead()).toEqual(['HR', 'Payroll'])
    expect([await opens(P.editor, ids.pay!), await opens(P.viewer, ids.pay!)]).toEqual([200, 404])
  })

  test('a group that was read half an hour ago is not read again for another file, and its file counts as of then', async () => {
    m.put(doc('pay'))
    m.groups.set('HR', [them('viewer')])
    m.who = () => only(team('HR'))
    const { sourceId } = await copied()
    await later(sourceId, 30)
    m.put(doc('plan'))
    await copied(sourceId)
    m.forget()
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 30], plan: ['mirrored', null, 30] })
    // so nobody is shown a file by people of a group that are older than an hour
    m.groups.set('HR', [])
    await later(sourceId, 31)
    expect((await finds(P.viewer)).names).toEqual([])
    expect(groupsRead()).toEqual(['HR'])
  })

  test('each layer asks for its own: who may see the page but not its parent does not read it', async () => {
    m.put(doc('page'))
    says({ page: { layers: [[them('viewer'), them('editor')], [them('editor')]] } })
    const { sourceId, ids } = await copied()
    expect([await opens(P.editor, ids.page!), await opens(P.viewer, ids.page!)]).toEqual([200, 404])
    says({ page: { layers: [[them('viewer'), them('editor')], [them('editor'), them('viewer')], []] } })
    await later(sourceId, 61)
    expect([await opens(P.editor, ids.page!), await opens(P.viewer, ids.page!)]).toEqual([404, 404])
  })

  test('people and groups that no file names any more are forgotten after two days, and their addresses with them', async () => {
    m.put(doc('pay'))
    m.groups.set('HR', [them('viewer')])
    says({ pay: only(team('HR'), them('editor')) })
    const { sourceId } = await copied()
    const names = async () => ((await w.t.admin`select external_id as id from knowledge_principals where source_id = ${sourceId} and kind in ('person', 'group') order by 1`) as Array<{ id: string }>).map((p) => p.id)
    expect(await names()).toEqual(['HR', 'u-editor', 'u-viewer'])
    says({ pay: only(them('editor')) })
    await later(sourceId, 49 * 60)
    await makeDue(sourceId)
    expect(await reads()).toEqual(['done'])
    await later(sourceId, 49 * 60)
    await makeDue(sourceId)
    expect(await reads()).toEqual(['done'])
    expect(await names()).toEqual(['u-editor'])
  })

  test('a file that is attached to another original has its readers, and is asked about by it', async () => {
    m.put(doc('page'), doc('table', { attachedTo: 'page' }))
    says({ page: only(them('viewer')), table: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    says({ page: only(them('editor')), table: only(them('editor')) })
    await later(sourceId, 61)
    expect([await opens(P.viewer, ids.table!), await opens(P.editor, ids.table!)]).toEqual([404, 200])
  })
})

// ── every day ────────────────────────────────────────────────────────────────

describe('the daily reading', () => {
  test('reads the permissions of every file again when they are 18 hours old, also when nothing changed there', async () => {
    m.put(doc('pay'), doc('plan'))
    says({ pay: only(them('viewer')), plan: only(them('viewer')) })
    const { sourceId } = await copied()
    // the end of the sync made it due; everything is fresh, so nothing is asked, and it is due when the oldest is 18 hours old
    expect(await reads()).toEqual(['done'])
    expect(asked()).toEqual([])
    expect(await dueIn(sourceId)).toBe(18 * 60)
    says({ pay: only(them('editor')), plan: only(them('viewer')) })
    await later(sourceId, 17 * 60)
    expect(await reads()).toEqual([])
    await later(sourceId, 61)
    expect(await listed(P.viewer)).toEqual(['pay.md', 'plan.md'])
    expect(await reads()).toEqual(['done'])
    expect(asked()).toEqual(['pay', 'plan'])
    // no answer asked for it: the names in the list went by the reading alone, and no copy was made
    expect(await listed(P.viewer)).toEqual(['plan.md'])
    expect(await kept(sourceId)).toEqual({ pay: ['mirrored', null, 0], plan: ['mirrored', null, 0] })
    expect(m.calls.filter((c) => !c.startsWith('who '))).toEqual([])
    expect(await dueIn(sourceId)).toBe(18 * 60)
  })

  test('a file that nobody could ask about for 24 hours is closed for everyone, says why, and opens again when the source answers', async () => {
    m.put(doc('pay'), doc('plan'))
    says({ pay: only(them('viewer')), plan: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    m.who = () => Promise.reject(new ConnectorError('unavailable'))
    await later(sourceId, 23 * 60)
    await makeDue(sourceId)
    expect(await reads()).toEqual(['done'])
    expect(await listed(P.viewer)).toEqual(['pay.md', 'plan.md'])
    await later(sourceId, 61)
    await makeDue(sourceId)
    await reads()
    expect(await kept(sourceId)).toEqual({ pay: ['unknown', 'check_failed', null], plan: ['unknown', 'check_failed', null] })
    expect(await listed(P.viewer)).toEqual([])
    expect(await opens(P.viewer, ids.pay!)).toBe(404)
    expect(await closed(sourceId)).toEqual({ 'pay.md': 'check_failed', 'plan.md': 'check_failed' })
    says({ pay: only(them('viewer')), plan: only(them('viewer')) })
    await makeDue(sourceId)
    await reads()
    expect(await listed(P.viewer)).toEqual(['pay.md', 'plan.md'])
  })

  test('one file that the source fails for does not hold up the others, and is asked about again', async () => {
    const all = Array.from({ length: 60 }, (_, i) => `rule-${String(i).padStart(2, '0')}`)
    m.put(...all.map((id) => doc(id)))
    m.who = () => only(them('viewer'))
    const { sourceId } = await copied(undefined, { many: true })
    await later(sourceId, 19 * 60)
    m.who = ({ externalId }) => {
      if (externalId === 'rule-07') throw new ConnectorError('unavailable')
      return only(them('editor'))
    }
    expect(await reads()).toEqual(['done'])
    const after = await kept(sourceId)
    expect(after['rule-07']).toEqual(['mirrored', null, 19 * 60])
    expect(all.filter((id) => after[id]![2] === 0)).toHaveLength(59)
    // soon again, and not in 18 hours
    expect(await dueIn(sourceId)).toBe(30)
  })

  test('five files in a row without an answer: the source is not there, and is left alone for ten minutes', async () => {
    m.put(...Array.from({ length: 30 }, (_, i) => doc(`rule-${i}`)))
    m.who = () => only(them('viewer'))
    const { sourceId } = await copied(undefined, { many: true })
    await later(sourceId, 19 * 60)
    m.who = () => Promise.reject(new ConnectorError('unavailable'))
    expect(await reads()).toEqual(['waits'])
    expect(asked().length).toBeLessThan(20)
    expect(await dueIn(sourceId)).toBe(10)
    m.who = () => Promise.reject(new ConnectorError('unauthorized'))
    await makeDue(sourceId)
    expect(await reads()).toEqual(['waits'])
    expect(await dueIn(sourceId)).toBe(60)
  })

  test('a source that asked for time is not asked before it is over, by nobody', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids, name } = await copied()
    await later(sourceId, 61)
    m.who = () => Promise.reject(new ConnectorError('throttled', { retryAfter: '600' }))
    expect(await finds(P.viewer)).toEqual({ names: [], notChecked: [name] })
    m.forget()
    says({ pay: only(them('viewer')) })
    expect(await opens(P.viewer, ids.pay!)).toBe(503)
    await later(sourceId, 18 * 60)
    await makeDue(sourceId)
    expect(await reads()).toEqual(['waits'])
    expect(asked()).toEqual([])
    w.clock.now += 601_000
    expect(await opens(P.viewer, ids.pay!)).toBe(200)
    expect(asked()).toEqual(['pay'])
  })

  test('RPL-9: the source of a project whose system was switched off rests, but who may read its files is asked as before: they stay open, and a right that is taken away there counts', async () => {
    m.put(doc('pay'), doc('plan'))
    says({ pay: only(them('viewer')), plan: only(them('viewer')) })
    const { sourceId } = await copied()
    await reads()
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      says({ pay: only(them('editor')), plan: only(them('viewer')) })
      await later(sourceId, 18 * 60 + 1)
      expect(await reads()).toEqual(['done'])
      expect(asked()).toEqual(['pay', 'plan'])
      expect(await listed(P.viewer)).toEqual(['plan.md'])
    } finally {
      await turnOn()
    }
  })

  test('a paused source is not asked, and its files close after a day', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids } = await copied()
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${sourceId}`
    await later(sourceId, 61)
    expect(await opens(P.viewer, ids.pay!)).toBe(503)
    await later(sourceId, 24 * 60)
    await makeDue(sourceId)
    expect(await reads()).toEqual([])
    expect(asked()).toEqual([])
    expect(await kept(sourceId)).toEqual({ pay: ['unknown', 'check_failed', null] })
    expect(await dueIn(sourceId)).toBe(60)
  })

  test('the switch: while it is off no source is asked by anybody, a copy stays closed, and nothing is lost when it is on again', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId, ids, name } = await copied()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_source_permissions', { enabled: false, percent: 0 }]])), logger: log.logger })
    await flags.refresh()
    const switched = w.app({ deps: { knowledgeConnectors: depsWith([m]).connectors, flags } })
    switches.off = true
    expect((await finds(P.viewer, switched)).names).toEqual(['pay.md'])
    await later(sourceId, 61)
    expect(await finds(P.viewer, switched)).toEqual({ names: [], notChecked: [name] })
    expect(await opens(P.viewer, ids.pay!, switched)).toBe(503)
    m.put(doc('new'))
    await sync(sourceId, { deps: depsWith([m], { asksReaders: () => false }) })
    expect((await kept(sourceId)).new).toEqual(['unknown', 'not_read_yet', null])
    expect(await reads()).toEqual([])
    expect(await dueIn(sourceId)).toBe(30)
    expect(asked()).toEqual([])
    switches.off = false
    says({ pay: only(them('viewer')), new: only(them('viewer')) })
    await makeDue(sourceId)
    expect(await reads()).toEqual(['done'])
    await convert()
    expect((await finds(P.viewer)).names).toEqual(['new.md', 'pay.md'])
  })

  test('runs one after the other, each with its lease: one that lost it stops, one that was lost is made up for', async () => {
    m.put(...Array.from({ length: 90 }, (_, i) => doc(`rule-${String(i).padStart(2, '0')}`)))
    m.who = () => only(them('viewer'))
    const { sourceId } = await copied(undefined, { many: true })
    await later(sourceId, 19 * 60)
    // each run has time for one call: three of 40, 40 and 10 files, and one that finds the end
    expect(await reads({ runMs: 0 })).toEqual(['went_on', 'went_on', 'went_on', 'done'])
    expect(asked()).toHaveLength(90)

    await later(sourceId, 19 * 60)
    m.forget()
    await startDueReadings(readersDeps(), { db: w.t.db, log: log.logger })
    // two instances at the same minute: one run
    await startDueReadings(readersDeps(), { db: w.t.db, log: log.logger })
    const [job, ...more] = await jobs()
    expect(more).toEqual([])
    // the same job twice, as after a crash: the second one has lost its lease when the first one went on
    expect(await run(job!.payload, { runMs: 0 })).toBe('went_on')
    expect(await run(job!.payload, { runMs: 0 })).toBe('lost')
    await w.t.admin`delete from jobs where kind = ${READERS_JOB}`
    // the next run never ran: its lease ends, and the source is due again
    expect(await dueIn(sourceId)).toBe(15)
    await w.t.admin`update knowledge_sources set readers_next_at = now() - interval '1 second' where id = ${sourceId}`
    expect(await reads()).toEqual(['done'])
    expect(asked()).toHaveLength(90)
    // an Admin who chose another rule ends the run that goes on
    await later(sourceId, 19 * 60)
    await startDueReadings(readersDeps(), { db: w.t.db, log: log.logger })
    const [last] = await jobs()
    expect((await app.call(P.admin, 'PUT', `${org()}/knowledge-sources/${sourceId}/readers`, { rule: 'everyone', confirmed: true })).status).toBe(200)
    expect(await run(last!.payload)).toBe('lost')
  })

  test('somebody mends the connection while the source still says that we may not ask: its answer of before closes no file for another day (#2506)', async () => {
    m.put(doc('pay'), doc('plan'))
    m.who = () => ({ reason: 'no_right' })
    const { sourceId } = await copied()
    expect(await kept(sourceId)).toMatchObject({ pay: ['unknown', 'no_right', expect.anything()] })
    const [source] = (await w.t.admin`select connection_id from knowledge_sources where id = ${sourceId}`) as Array<{ connection_id: string }>
    await later(sourceId, 19 * 60)
    let isMended = false
    m.who = async () => {
      if (!isMended) await w.t.db.withOrg(A, (tx) => readSoon(tx, { connectionId: source!.connection_id }))
      isMended = true
      return { reason: 'no_right' }
    }
    expect(await reads()).toEqual(['lost'])
    // the same minute's look finds it due, and asks anew
    m.who = () => only(them('viewer'))
    expect(await reads()).toEqual(['done'])
    expect((await finds(P.viewer)).names).toEqual(['pay.md', 'plan.md'])
  })

  test('a run knows its organisation: with a source of another one it does nothing', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId } = await copied()
    await later(sourceId, 19 * 60)
    await startDueReadings(readersDeps(), { db: w.t.db, log: log.logger })
    const [job] = await jobs()
    m.forget()
    expect(await run(job!.payload, { orgId: B })).toBe('lost')
    expect(asked()).toEqual([])
    for (const payload of [{}, { sourceId }, { sourceId: 'x', lease: 'now', after: null }]) await expect(run(payload)).rejects.toThrow('payload needs')
  })

  test('an organisation that is being deleted or is suspended is left alone', async () => {
    m.put(doc('pay'))
    says({ pay: only(them('viewer')) })
    const { sourceId } = await copied()
    await later(sourceId, 19 * 60)
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${A}`
    try {
      expect(await reads()).toEqual([])
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A}`
    }
    expect(await reads()).toEqual(['done'])
  })
})
