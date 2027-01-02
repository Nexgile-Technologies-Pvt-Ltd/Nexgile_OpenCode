/**
 * Notes on databases and terms of Specs beside the company map (CMP-6, PRV-6), by chance: people write, change and delete them, a program reads them with a model, without one and with one that breaks, people
 * decide which of two meanings is right, approve, change, stop and take out entries, a database is closed for somebody, a project becomes private, and people get other roles, in any order. What has to hold
 * after each step is written here out of the guide (docs/cloud/company-map-notes.md), for each person:
 *
 * - Each text has a name of its own. It stands nowhere where somebody reads who may not read the note, or that entry: in no list, no count, no message and no page.
 * - The list has every note and every term that the person may read, each once, and its numbers are right.
 * - A note and a term show the text of their entry as long as that counts, and their own words otherwise. What people wrote stays as they wrote it.
 * - What somebody decided holds until somebody changes the words, or decides otherwise.
 * - Once everything is read, nothing is read again: a model that is asked for the same every minute costs money for nothing.
 *
 * `NOTES_SEED` walks one of them again, `NOTES_STEPS` makes it longer.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import { CompanyMapEntry, CompanyMapList, type CompanyNote, CompanyNotes, DataNote, SpecTerm } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type NotesWorld, notesWorld } from './notes-world.ts'

const SEED = Number(process.env.NOTES_SEED ?? 20270102)
const STEPS = Number(process.env.NOTES_STEPS ?? 60)
const WORDS = ['active customer', 'net turnover', 'late order']
const TABLES = ['sales.orders', 'sales.customers']
const DAYS = [30, 60, 90]

let n: NotesWorld
beforeAll(async () => { n = await notesWorld() }, 120_000)
afterAll(() => n?.close(), 60_000)

/** The same numbers for the same seed, on every machine. */
function chance(seed: number) {
  let state = seed >>> 0
  const next = (): number => { state = (state + 0x6d2b79f5) >>> 0; let x = state; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
  const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  return { next, one, is: (often: number): boolean => next() < often }
}
const daysIn = (text: string): string | undefined => /last (\d+) days/.exec(text)?.[1]
/** A model that says what stands there: two texts mean the same when they name the same days. */
const reads = (): DraftModel => ({
  async ask({ text }) {
    const { said, pairs } = JSON.parse(text) as { said?: Array<{ id: string; table?: string }>; pairs?: Array<{ id: string; first: string; second: string }> }
    const answer = said ? { said: said.map(({ id, table }) => ({ id, is: table ? 'rule' : 'word', same_as: '' })) } : { pairs: pairs!.map(({ id, first, second }) => ({ id, by: '', says: daysIn(first) === daysIn(second) ? 'same' : 'other' })) }
    return { text: JSON.stringify(answer), model: 'made-up', usage: { input: 10, output: 5 } }
  },
})
const breaks = (): DraftModel => ({ ask: async () => { throw new Error('the model is away') } })

interface Written {
  from: 'note' | 'term'; id: string; about: string; text: string; tag: string; by: string
  /** Its database, or its project. Null: a term of the organisation. */
  place: string | null
  version: number
  /** What somebody decided last about these words. */
  right: 'entry' | 'this' | 'both' | null
}

test(`notes and terms by chance, ${STEPS} steps (seed ${SEED})`, async () => {
  const by = chance(SEED)
  const log: string[] = []
  const people: Record<string, Person> = { owner: n.P.owner, admin: n.P.admin, editor: n.P.editor, member: n.P.member, viewer: n.P.viewer }
  const NAMES = Object.keys(people)
  const roles: Record<string, string> = { owner: 'owner', admin: 'admin', editor: 'editor', member: 'editor', viewer: 'viewer' }
  const approves = (name: string): boolean => roles[name] === 'owner' || roles[name] === 'admin'
  const asks = (name: string): boolean => roles[name] !== 'viewer'
  const sources: Record<string, string> = { Sales: (await n.connect('Sales')).id, Books: (await n.connect('Books')).id }
  const closedFor: Record<string, ReadonlySet<string>> = { Sales: new Set(), Books: new Set() }
  const projects: Record<string, { id: string; isPrivate: boolean }> = { SHOP: { id: await n.project('SHOP'), isPrivate: false }, TILL: { id: await n.project('TILL'), isPrivate: false } }
  const written: Written[] = []
  /** Every text that was ever written, by its name, and whether it may be read by everybody now: as a term that was read by the program for everybody, or because somebody called it right for an entry. */
  const tags = new Map<string, { from: 'note' | 'term' | 'entry'; place: string | null; isOut: boolean }>()
  let count = 0
  const aText = (from: 'note' | 'term' | 'entry', place: string | null): { text: string; tag: string } => {
    const tag = `q${(count += 1)}z`
    tags.set(tag, { from, place, isOut: false })
    return { text: `An order within the last ${by.one(DAYS)} days, says ${tag}.`, tag }
  }

  // ── who may read what ──────────────────────────────────────────────────────

  const readsSource = (name: string, source: string): boolean => asks(name) && (approves(name) || !closedFor[source]!.has(name))
  const readsProject = (name: string, project: string | null): boolean => project === null || !projects[project]!.isPrivate || name === 'editor' || approves(name)
  const readsIt = (name: string, { from, place }: Pick<Written, 'from' | 'place'>): boolean => (from === 'note' ? readsSource(name, place!) : readsProject(name, place))
  const mayRead = (name: string, tag: string): boolean => {
    const { from, place, isOut } = tags.get(tag)!
    return isOut || from === 'entry' || readsIt(name, { from, place })
  }

  const call = (name: string, method: string, path: string, body?: unknown) => n.app.call(people[name]!, method, path, body)
  const org = (path: string): string => `/api/v1/orgs/${n.A}${path}`
  const entries = async (name: string): Promise<CompanyMapList['entries']> => CompanyMapList.parse(await n.ok(call(name, 'GET', n.at('?limit=100')))).entries
  const entry = async (key: string, name = 'admin') => CompanyMapEntry.parse(await n.ok(call(name, 'GET', n.at(`/entries/${key}`))))

  // ── what has to hold ───────────────────────────────────────────────────────

  async function check(): Promise<void> {
    const raw = new Map(((await n.sql`select id, note as text from data_notes where org_id = ${n.A} union all select id, meaning from spec_terms where org_id = ${n.A}`) as unknown as Array<{ id: string; text: string }>).map(({ id, text }) => [id, text]))
    expect([...raw.keys()].sort()).toEqual(written.map(({ id }) => id).sort())
    for (const one of written) expect([one.about, raw.get(one.id)]).toEqual([one.about, one.text])
    for (const name of NAMES) {
      const read: string[] = []
      const get = async (path: string): Promise<unknown> => { const { status, body, text } = await call(name, 'GET', path); read.push(text); return status === 200 ? body : null }
      const list = CompanyNotes.parse(await get(n.at('/notes?limit=100')))
      const theirs = written.filter((one) => readsIt(name, one))
      expect([name, list.items.map(({ of }) => of).sort()]).toEqual([name, theirs.map(({ id }) => id).sort()])
      const counted = Object.fromEntries(Object.keys(list.counts).map((state) => [state, list.items.filter((one) => one.state === state).length]))
      expect([name, list.counts as unknown]).toEqual([name, counted])
      const seen = new Map((await entries(name)).map((one) => [`${one.kind}/${one.id}`, one]))
      const shown = new Map<string, { text: string; map: { state: string; entry: string; text: string | null } | undefined }>()
      for (const [source, id] of Object.entries(sources)) {
        const answer = (await get(org(`/data-connections/${id}/notes`))) as { items: unknown[] } | null
        expect([name, source, answer !== null]).toEqual([name, source, readsSource(name, source)])
        for (const one of (answer?.items ?? []).map((item) => DataNote.parse(item))) shown.set(one.id, { text: one.note, map: one.map as never })
      }
      for (const project of [null, ...Object.keys(projects)]) {
        const answer = (await get(project === null ? org('/spec-terms') : org(`/spec-projects/${projects[project]!.id}/terms`))) as { items: unknown[] } | null
        expect([name, project, answer !== null]).toEqual([name, project, readsProject(name, project)])
        for (const one of (answer?.items ?? []).map((item) => SpecTerm.parse(item))) shown.set(one.id, { text: one.meaning, map: one.map as never })
      }
      for (const word of WORDS) await get(n.at(`/known-word?word=${encodeURIComponent(word)}`))
      for (const key of seen.keys()) { await get(n.at(`/entries/${key}`)); await get(n.at(`/uses?entries=${encodeURIComponent(key)}`)) }
      await get(n.at('?limit=100'))
      await get(n.at('/versions/changes'))
      read.push(JSON.stringify(await n.told(people[name]!)))
      // no text stands where somebody reads who may not read it
      const found = [...new Set(read.join('\n').match(/q\d+z/g) ?? [])].filter((tag) => !mayRead(name, tag))
      if (found.length > 0) throw new Error(`${name} reads ${found.map((tag) => JSON.stringify([tag, tags.get(tag)])).join()}: ${read.filter((text) => found.some((tag) => text.includes(tag))).map((text) => text.slice(0, 1_500)).join('\n')}`)

      for (const item of list.items) {
        const one = written.find(({ id }) => id === item.of)!
        const where = [name, one.about, one.tag, item.state, item.entry && `${item.entry.kind}/${item.entry.id}`]
        // the list has the words of whoever wrote it
        expect([...where, item.text]).toEqual([...where, one.text])
        if (item.entry !== null) {
          const counts = seen.get(`${item.entry.kind}/${item.entry.id}`)
          expect([...where, counts !== undefined]).toEqual([...where, true])
        }
        if (item.state === 'taken_over') expect([...where, item.entry!.counts]).toEqual([...where, true])
        // a draft is for people who write, so for somebody who only reads it waits without a name
        if (item.state !== 'none' && item.state !== 'unread' && (asks(name) || item.state === 'taken_over')) expect([...where, item.entry !== null]).toEqual([...where, true])
        if (item.state === 'none' || item.state === 'unread') expect([...where, item.entry, item.id, item.may]).toEqual([...where, null, null, { decide: false, ask: false }])
        // what somebody decided holds, whatever a program reads or people do with the entry
        if (item.entry !== null && one.right === 'both') expect([...where, 'both']).toEqual([name, one.about, one.tag, 'own', where[4], 'both'])
        if (item.entry !== null && one.right === 'entry') expect([...where, item.state === 'taken_over' || item.state === 'proposed']).toEqual([...where, true])
        const there = shown.get(one.id)
        expect([...where, there !== undefined]).toEqual([...where, true])
        // one text, in one place
        if (there!.map?.state === 'taken_over') expect([...where, there!.text]).toEqual([...where, there!.map.text!])
        else expect([...where, there!.text]).toEqual([...where, one.text])
        // and it is what counts, also while a change waits beside it
        if (item.state === 'taken_over' && there!.map) expect([...where, there!.map.state, there!.map.text]).toEqual([...where, 'taken_over', item.entry!.text])
      }
    }
  }
  /** Once all is read, nothing is read again. */
  async function rests(): Promise<void> {
    const states = async () => CompanyNotes.parse(await n.ok(call('owner', 'GET', n.at('/notes?limit=100')))).items
    const before = new Map((await states()).map(({ of, state }) => [of, state]))
    for (let round = 0; ; round += 1) {
      const { read, again } = await n.read(reads())
      noteRead()
      if (read === 0 && again === 0) break
      if (round === 6) throw new Error('the program reads the same again and again')
    }
    // by then it has compared everything, and says "differs" where two texts name other days and nobody has decided, and nowhere else
    for (const { of, state, text, entry: about, isCompared } of await states()) {
      if (state === 'unread') throw new Error(`nobody reads ${text}`)
      // a program takes over what says the same as the entry that counts, and nothing else
      if (state === 'taken_over' && (before.get(of) === 'differs' || before.get(of) === 'unread') && daysIn(text) !== daysIn(about!.text ?? '')) throw new Error(`taken over, and it says something else: ${of} ${text} beside ${JSON.stringify(about)}`)
      if (state === 'differs' && isCompared && daysIn(text) === daysIn(about!.text ?? '')) throw new Error(`differs, and both say the same: ${of} ${text} beside ${JSON.stringify(about)}`)
    }
  }
  /** What the program could read by now: a term that everybody may read stands in the map from then on, for everybody who reads the map. */
  const noteRead = (): void => { for (const { tag, from, place } of written) if (from === 'term' && (place === null || !projects[place]!.isPrivate)) tags.get(tag)!.isOut = true }

  // ── what people do ─────────────────────────────────────────────────────────

  const rowOf = async (one: Written, name: string): Promise<CompanyNote | undefined> => CompanyNotes.parse(await n.ok(call(name, 'GET', n.at('/notes?limit=100')))).items.find(({ of }) => of === one.id)
  const anEntry = async (state?: string): Promise<CompanyMapEntry | null> => {
    const all = (await entries('owner')).filter((one) => state === undefined || one.state === state)
    return all.length === 0 ? null : entry(`${by.one(all).kind}/${by.one(all).id}`).catch(() => null)
  }
  const ACTS: Record<string, [often: number, () => Promise<string>]> = {
    note: [10, async () => {
      const place = by.one(Object.keys(sources))
      const name = by.one(['admin', 'editor', 'member'])
      const about = by.is(0.8) ? by.one(WORDS) : by.one(TABLES)
      const { text, tag } = aText('note', place)
      const [schema, table] = about.split('.')
      const answer = await call(name, 'POST', org(`/data-connections/${sources[place]}/notes`), { about: table === undefined ? { term: about } : { schema, table }, note: text })
      if (answer.status === 201) { const { note } = answer.body as { note: unknown }; const made = DataNote.parse(note); written.push({ from: 'note', id: made.id, about, text, tag, by: name, place, version: made.version, right: null }) }
      else expect([name, place, answer.status, readsSource(name, place)]).toEqual([name, place, answer.status === 409 ? 409 : readsSource(name, place) ? 201 : answer.status, answer.status === 409])
      return `${name} writes a note on ${about} in ${place}, ${text}: ${answer.status}`
    }],
    term: [10, async () => {
      const place = by.one([null, ...Object.keys(projects)])
      const name = place === null ? by.one(['admin', 'owner']) : 'editor'
      const about = by.one(WORDS)
      const { text, tag } = aText('term', place)
      const answer = await call(name, 'POST', n.terms(place && projects[place]!.id), { term: about, language: 'en', meaning: text, allowed: [], avoid: [], exceptions: [], codeName: null, ownerUserId: null })
      if (answer.status === 201) { const made = SpecTerm.parse(answer.body); written.push({ from: 'term', id: made.id, about, text, tag, by: name, place, version: made.revision, right: null }) }
      return `${name} writes the term ${about} in ${place ?? 'the organisation'}, ${text}: ${answer.status}`
    }],
    change: [8, async () => {
      if (written.length === 0) return 'nothing to change'
      const one = by.one(written)
      if (!readsIt(one.by, one)) return `${one.by} does not see ${one.tag}`
      const { text, tag } = aText(one.from, one.place)
      const isTaken = (await rowOf(one, one.by))?.state === 'taken_over'
      let status: number
      if (one.from === 'note') {
        const answer = await call(one.by, 'PATCH', org(`/data-connections/${sources[one.place!]}/notes/${one.id}`), { expectedVersion: one.version, note: text })
        status = answer.status
        if (status === 200) one.version = DataNote.parse((answer.body as { note: unknown }).note).version
      } else {
        const now = ((await n.ok(call(one.by, 'GET', n.terms(one.place && projects[one.place]!.id)))) as { items: unknown[] }).items.map((item) => SpecTerm.parse(item)).find(({ id }) => id === one.id)!
        const { revision, term, language, allowed, avoid, exceptions, codeName, state, ownerUserId } = now
        const answer = await call(one.by, 'PUT', `${n.terms(one.place && projects[one.place]!.id)}/${one.id}`, { revision, term, language, meaning: text, allowed, avoid, exceptions, codeName, state, ownerUserId })
        status = answer.status
      }
      // what the map says is changed in the map
      expect([one.about, one.tag, status]).toEqual([one.about, one.tag, isTaken ? 409 : 200])
      if (status === 200) Object.assign(one, { text, tag, right: null })
      return `${one.by} changes ${one.about} to ${text}: ${status}`
    }],
    remove: [3, async () => {
      if (written.length === 0) return 'nothing to delete'
      const one = by.one(written)
      if (!readsIt(one.by, one)) return `${one.by} does not see ${one.tag}`
      const path = one.from === 'note' ? org(`/data-connections/${sources[one.place!]}/notes/${one.id}`) : `${n.terms(one.place && projects[one.place]!.id)}/${one.id}`
      const { status } = await call(one.by, 'DELETE', path)
      expect(status).toBeLessThan(300)
      written.splice(written.indexOf(one), 1)
      return `${one.by} deletes ${one.about} ${one.tag}`
    }],
    read: [14, async () => {
      const kind = by.one(['reads', 'reads', 'none', 'breaks'])
      const { read, entries: made, differ, again } = await n.read(kind === 'reads' ? reads() : kind === 'none' ? null : breaks())
      noteRead()
      return `the program reads (${kind}): ${read} read, ${made} are entries, ${differ} differ, ${again} again`
    }],
    decide: [12, async () => {
      const name = by.one(['owner', 'admin', 'editor'])
      const list = CompanyNotes.parse(await n.ok(call(name, 'GET', n.at('/notes?limit=100')))).items.filter(({ id }) => id !== null)
      if (list.length === 0) return 'nothing to decide'
      const row = by.one(list)
      const right = by.one(['entry', 'this', 'both'] as const)
      const answer = await call(name, 'POST', n.at(`/notes/${row.id}`), { right, expectedVersion: row.version })
      expect([name, row.may.decide, answer.status === 200]).toEqual([name, row.may.decide, row.may.decide])
      const one = written.find(({ id }) => id === row.of)!
      if (answer.status === 200 && right === 'this') tags.get(one.tag)!.isOut = true
      if (answer.status === 200) {
        one.right = right
        const now = (await rowOf(one, name))!
        const wanted = right === 'both' ? ['own'] : right === 'entry' ? ['taken_over', 'proposed'] : ['proposed', 'taken_over']
        expect([one.about, one.tag, right, wanted.includes(now.state)]).toEqual([one.about, one.tag, right, true])
      }
      return `${name} decides about ${one.about} ${one.tag} beside ${row.entry?.kind}/${row.entry?.id}: ${right}: ${answer.status}`
    }],
    approve: [10, async () => {
      const one = await anEntry('draft')
      if (!one) return 'no draft'
      const name = by.one(['owner', 'admin'])
      const key = `${one.kind}/${one.id}`
      const now = await entry(key, name)
      const answer = await call(name, 'POST', n.at(`/entries/${key}`), { decision: 'approve', seen: now.digest, revision: now.revision })
      return `${name} approves ${key}: ${answer.status}${answer.status === 200 ? '' : ` ${answer.text.slice(0, 160)}`}`
    }],
    word: [6, async () => {
      const one = await anEntry()
      if (!one) return 'no entry'
      const key = `${one.kind}/${one.id}`
      const name = by.one(['admin', 'editor'])
      const { text } = aText('entry', null)
      const before = await call(name, 'GET', n.at(`/entries/${key}`))
      if (before.status !== 200) return `${name} does not see ${key}`
      const { revision, content } = CompanyMapEntry.parse(before.body)
      const answer = await call(name, 'POST', n.at(`/entries/${key}`), { decision: 'change', revision, content: { ...content, description: text } })
      return `${name} changes ${key} to ${text}: ${answer.status}`
    }],
    stop: [2, async () => {
      const one = await anEntry('approved')
      if (!one) return 'nothing counts'
      const { status } = await call('owner', 'POST', n.at(`/entries/${one.kind}/${one.id}`), { decision: 'stop', revision: one.revision, note: 'Not any more.' })
      return `owner stops ${one.kind}/${one.id}: ${status}`
    }],
    out: [2, async () => {
      const one = await anEntry()
      if (!one) return 'no entry'
      const { status } = await call('owner', 'POST', n.at(`/entries/${one.kind}/${one.id}`), { decision: 'take_out', revision: one.revision })
      return `owner takes ${one.kind}/${one.id} out: ${status}`
    }],
    back: [2, async () => {
      const keys = (await n.sql`select kind || '/' || entry_id as key, revision from company_map_entries where org_id = ${n.A} and state = 'removed'`) as unknown as Array<{ key: string; revision: number }>
      if (keys.length === 0) return 'nothing is out'
      const { key, revision } = by.one(keys)
      const { status } = await call('owner', 'POST', n.at(`/entries/${key}`), { decision: 'bring_back', revision })
      return `owner brings ${key} back: ${status}`
    }],
    audience: [4, async () => {
      const source = by.one(Object.keys(sources))
      const closed = new Set(['editor', 'member'].filter((name) => asks(name) && by.is(0.5)))
      const open = NAMES.filter((name) => asks(name) && !closed.has(name))
      await n.change(sources[source]!, { audience: closed.size === 0 ? { of: 'everyone', people: [] } : { of: 'people', people: open.map((name) => people[name]!.userId) } })
      closedFor[source] = closed.size === 0 ? new Set() : new Set(NAMES.filter((name) => !open.includes(name)))
      return `${source} is closed for ${[...closedFor[source]!].join(', ') || 'nobody'}`
    }],
    visibility: [3, async () => {
      const project = by.one(Object.keys(projects))
      const now = projects[project]!
      now.isPrivate = !now.isPrivate
      await n.sql`update spec_projects set visibility = ${now.isPrivate ? 'private' : 'organisation'} where id = ${now.id}`
      return `${project} is ${now.isPrivate ? 'private' : 'open'}`
    }],
    role: [2, async () => {
      roles.member = roles.member === 'editor' ? 'viewer' : 'editor'
      await n.sql`update memberships set role = ${roles.member} where org_id = ${n.A} and user_id = ${people.member!.userId}`
      return `member is ${roles.member}`
    }],
  }
  const acts = Object.entries(ACTS).flatMap(([name, [often]]) => Array.from({ length: often }, () => name))

  try {
    for (let step = 1; step <= STEPS; step++) {
      // some of them are there from the beginning
      const act = step <= 6 ? by.one(['note', 'term']) : by.one(acts)
      log.push(`${step} ${act}`)
      log[log.length - 1] += `: ${await ACTS[act]![1]()}`
      await check()
      if (step % 15 === 0) { log.push('everything is read'); await rests(); await check() }
    }
  } catch (error) {
    console.error(log.join('\n'))
    throw error
  }
  console.info(`${written.length} notes and terms, ${(await entries('owner')).length} entries, ${count} texts`)
}, 1_200_000)
