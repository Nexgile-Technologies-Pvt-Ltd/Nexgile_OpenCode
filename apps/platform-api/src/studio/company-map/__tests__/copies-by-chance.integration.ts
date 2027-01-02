/**
 * CMP-5 (#2437), PRV-6 (#2481): the way between the company map and projects of Studio, by chance. Four people take entries into two projects, change them there, throw them away, write some of their
 * own, bring an older version back and give them to the map, while the texts of the map change and the rights to its two sources come and go. What has to come of it is written here a second time, out of the guide
 * (docs/agents/from-company-map.md), and after each step what everybody sees of both sides is held against it.
 *
 * Every text has a name of its own (T12x), so an answer with the words of a source that somebody may not ask is found wherever it stands.
 *
 * `COPIES_SEED` walks one of them again, `COPIES_STEPS` makes it longer.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StudioMapEntriesPage, StudioMapProjects, StudioProjectCompanyMap, StudioTakeEffect, StudioGiveEffect } from '@nexgile/platform-client'
import { parse, stringify } from 'yaml'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { from } from '../../../company-map/__tests__/company-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, key, pathOf, type CopiesWorld } from './copies-world.ts'

const SEED = Number(process.env.COPIES_SEED ?? 20270102)
const STEPS = Number(process.env.COPIES_STEPS ?? 60)

type Source = 'crm' | 'erp'
/** Every entry, with what it names and in which source it lies. A thing lies where its parts do. */
const ENTRIES: Readonly<Record<string, { names: readonly string[]; in: readonly Source[]; parts?: Readonly<Partial<Record<Source, string>>>; content: object }>> = {
  'object/customer': { names: [], in: ['crm'], content: { source: from('crm', 'sales.customer') } },
  'object/debtor': { names: [], in: ['erp'], content: { source: from('erp', 'sales.debtor') } },
  'object/invoice': { names: [], in: ['erp'], content: { source: from('erp', 'sales.invoice') } },
  'link/belongs-to': { names: ['object/customer', 'object/invoice'], in: ['crm', 'erp'], content: { source: from('erp') } },
  'number/turnover': { names: ['object/invoice'], in: ['erp'], content: { source: from('erp') } },
  'thing/client': { names: [], in: [], parts: { crm: 'object/customer', erp: 'object/debtor' }, content: { in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'debtor', key: 'number' } }, leading: 'crm' } },
  'word/sales': { names: ['number/turnover'], in: ['erp'], content: { stands_for: { number: 'turnover' } } },
  'word/patron': { names: ['thing/client'], in: [], content: { stands_for: { thing: 'client' } } },
}
const ours = { owner: 'role:sales', source: from('erp'), valid: { from: '2026-01-01', until: null } }
/** What people write in a project themselves. The map begins without the last two of them, and has other ones with the names of the first two. */
const OWN: Readonly<Record<string, { names: readonly string[]; in: readonly Source[]; content: object }>> = {
  'number/turnover': { names: ['object/invoice'], in: ['erp'], content: { object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'day', ...ours } },
  'word/sales': { names: ['number/turnover'], in: ['erp'], content: { stands_for: { number: 'turnover' }, ...ours } },
  'number/rebate': { names: ['object/invoice'], in: ['erp'], content: { object: 'invoice', formula: 'sum(amount) / 10', unit: 'EUR', day: 'day', ...ours } },
  'word/rebate': { names: ['number/rebate'], in: ['erp'], content: { stands_for: { number: 'rebate' }, ...ours } },
}
const ABOUT: Readonly<Record<string, { names: readonly string[]; in: readonly Source[]; parts?: Readonly<Partial<Record<Source, string>>> }>> = { ...OWN, ...ENTRIES }
const NAMES = Object.keys(ABOUT)
const FIELDS = ['title', 'description'] as const
type Text = Record<(typeof FIELDS)[number], string>
interface Copy { /** What counted in the map when it was taken. Null: the project wrote it itself. */ base: Text | null; here: Text; /** The sources of which the project has a part of a thing. */ parts: Source[] }
type Copies = Record<string, Copy>
interface Project { id: string; title: string; /** What each version has, the newest one last. */ versions: Copies[] }

let t: CopiesWorld
const people = new Map<string, Person>()
beforeAll(async () => {
  t = await copiesWorld('map-chance')
  for (const [name, one] of [['owner', t.m.owner], ['editor', t.m.editor], ['other', t.other], ['viewer', t.m.viewer]] as const) people.set(name, one)
}, 180_000)
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
}, 60_000)

/** The same numbers for the same seed, on every machine. */
function chance(seed: number) {
  let state = seed >>> 0
  const next = (): number => { state = (state + 0x6d2b79f5) >>> 0; let n = state; n = Math.imul(n ^ (n >>> 15), n | 1); n ^= n + Math.imul(n ^ (n >>> 7), n | 61); return ((n ^ (n >>> 14)) >>> 0) / 4294967296 }
  const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  return { next, one, some: <T>(of: readonly T[], most: number): T[] => [...new Set(Array.from({ length: 1 + Math.floor(next() * most) }, () => one(of)))] }
}
const isAlike = (one: Text, other: Text): boolean => FIELDS.every((field) => one[field] === other[field])

test(`${STEPS} steps with seed ${SEED}: a project has what its people took and wrote, and everybody sees of the map what is theirs`, async () => {
  const { next, one, some } = chance(SEED)
  const { m } = t
  const WRITERS = ['owner', 'editor', 'other']
  /** Whoever looks after the sources may ask each of them. */
  const rights = new Map<Source, Set<string>>([['crm', new Set(['editor', 'other', 'viewer'])], ['erp', new Set(['editor', 'other'])]])
  const may = (who: string, source: Source): boolean => who === 'owner' || rights.get(source)!.has(who)
  const openRights = async (source: Source) => m.openFor(source, [...rights.get(source)!].map((name) => people.get(name)!))

  // ── the rules, written a second time ──
  /** The parts of a thing that are theirs. */
  const partsOf = (who: string, name: string): Source[] => (Object.keys(ABOUT[name]!.parts ?? {}) as Source[]).filter((source) => may(who, source))
  const sees = (who: string, name: string): boolean => {
    const { names, in: sources, parts } = ABOUT[name]!
    return sources.every((source) => may(who, source)) && names.every((other) => sees(who, other)) && (!parts || partsOf(who, name).length > 0)
  }
  const isCut = (who: string, name: string): boolean => partsOf(who, name).length < Object.keys(ABOUT[name]!.parts ?? {}).length
  const map = new Map<string, { text: Text; isOut: boolean; was: Text[] }>()
  const inMap = (name: string): boolean => map.get(name)?.isOut === false
  const counts = (who: string, name: string): boolean => inMap(name) && sees(who, name)
  /** How a copy stands for somebody. What the project wrote itself is `own`. */
  const stateOf = (who: string, name: string, copy: Copy): string => {
    if (copy.base === null) return 'own'
    if (!sees(who, name)) return 'closed'
    const changed = !isCut(who, name) && (!isAlike(copy.here, copy.base) || copy.parts.length < Object.keys(ABOUT[name]!.parts ?? {}).length) ? ' changed' : ''
    if (!inMap(name)) return `gone${changed}`
    if (isCut(who, name)) return 'part'
    return `${isAlike(copy.base, map.get(name)!.text) ? 'same' : 'newer'}${changed}`
  }
  /** The sources of an entry and of everything that it names. */
  const restsOn = (who: string, name: string): Source[] => [...ABOUT[name]!.in, ...partsOf(who, name), ...ABOUT[name]!.names.flatMap((other) => restsOn(who, other))]
  const namesOf = (who: string, name: string): string[] => [...ABOUT[name]!.names, ...partsOf(who, name).map((source) => ABOUT[name]!.parts![source]!)]
  /** What is taken with these, and what is refused. */
  function takenWith(who: string, has: Copies, keys: readonly string[]): { taken: string[]; refused: string[] } {
    const taken = new Set<string>()
    const refused: string[] = []
    for (const name of keys) {
      if (!counts(who, name)) { refused.push(`${name} gone`); continue }
      if (has[name] && (/^(part|closed)/.test(stateOf(who, name, has[name]!)) || (has[name]!.base === null && isCut(who, name)))) { refused.push(`${name} part`); continue }
      const reached = new Set([name])
      for (const at of reached) for (const other of namesOf(who, at)) reached.add(other)
      for (const at of reached) if (at === name || !has[at] || /^(newer|gone|own)/.test(stateOf(who, at, has[at]!))) taken.add(at)
    }
    return { taken: [...taken].sort(), refused: refused.sort() }
  }
  /** The places that both sides changed, each to something else. Of what the project wrote itself nobody knows which place came first: it is the whole file. */
  const both = (name: string, { base, here }: Copy): Array<keyof Text | ''> => {
    const now = map.get(name)!.text
    return base === null ? (isAlike(here, now) ? [] : ['']) : FIELDS.filter((field) => here[field] !== base[field] && now[field] !== base[field] && now[field] !== here[field])
  }

  // ── the world ──
  let texts = 0
  /** The name of every text of the map, with the entry that says it. */
  const saidBy = new Map<string, string>()
  const words = (name: string | null): string => { const text = `${name ? 'T' : 'P'}${++texts}x`; if (name) saidBy.set(text, name); return text }
  await t.empty()
  for (const source of ['crm', 'erp'] as const) await openRights(source)
  for (const name of Object.keys(ENTRIES)) {
    const text = { title: words(name), description: words(name) }
    await m.addApproved(name, { ...text, ...ENTRIES[name]!.content, valid: { from: '2026-01-01', until: null } }, m.owner)
    map.set(name, { text, isOut: false, was: [] })
  }
  const projects: Project[] = []
  for (const title of ['Sales desk', 'Key customers']) projects.push({ id: await t.project(undefined, m.editor, title), title, versions: [{}] })
  const now = ({ versions }: Project): Copies => versions.at(-1)!
  const wrote = (project: Project, change: (copies: Copies) => void): void => { const copies = structuredClone(now(project)); change(copies); project.versions.push(copies) }

  /** What the routes say to somebody. No word of an entry that is not theirs is in it, except what the files of the project say, which everybody reads who may open it. */
  async function told(who: string, project: Project | null, method: string, rest: string, body?: object, status = 200): Promise<any> {
    const answer = await t.call(people.get(who)!, method, project ? `/projects/${project.id}${rest}` : rest, body)
    expect([method, rest, answer.status, answer.text.slice(0, 700)]).toEqual([method, rest, status, expect.any(String)])
    const open = new Set((project ? [project] : projects).flatMap(({ versions }) => versions.flatMap((copies) => Object.values(copies).flatMap(({ here }) => Object.values(here)))))
    const found = new Set(answer.text.match(/\bT\d+x\b/g) ?? [])
    expect([who, rest, [...found].filter((text) => !open.has(text) && !sees(who, saidBy.get(text)!)).map((text) => `${text} of ${saidBy.get(text)}`)]).toEqual([who, rest, []])
    return answer.body
  }

  // ── what people do ──
  const acts: Record<string, () => Promise<string | null>> = {
    async right() {
      const [who, source] = [one(['editor', 'other']), one(['crm', 'erp'] as const)]
      const isOpen = rights.get(source)!.has(who)
      if (isOpen && next() < 0.4) return null
      if (isOpen) rights.get(source)!.delete(who); else rights.get(source)!.add(who)
      await openRights(source)
      return `${who} ${isOpen ? 'loses' : 'gets'} ${source}`
    },
    /** Another text counts, or one that counted before. */
    async change() {
      const name = one(NAMES.filter(inMap))
      const entry = map.get(name)!
      const before = next() < 0.25 && entry.was.length > 0 ? one(entry.was) : null
      const text = before ?? { ...entry.text, [one(FIELDS)]: words(name) }
      if (isAlike(text, entry.text)) return null
      const { revision, content } = await m.entry(name, m.owner)
      await m.decide(name, { decision: 'change', revision, content: { ...content, ...text } } as never, m.owner)
      await m.approve(name)
      entry.was.push(entry.text)
      entry.text = { ...text }
      return `the map says of ${name}: ${text.title}, ${text.description}${before ? ', as before' : ''}`
    },
    /** Somebody else is responsible for it in the map. Who that is in a project is for the project to say. */
    async hand() {
      const name = one(NAMES.filter(inMap))
      const { revision, content: { owner } } = await m.entry(name, m.owner)
      const next = [m.owner, m.editor].map(({ userId }) => `person:${userId}`).find((each) => each !== owner)!
      await m.decide(name, { decision: 'give', owner: next, revision }, m.owner)
      return `somebody else is responsible for ${name}`
    },
    async out() {
      const name = one(NAMES)
      if (!inMap(name) || NAMES.some((other) => inMap(other) && namesOf('owner', other).includes(name))) return null
      await m.decide(name, { decision: 'take_out', revision: (await m.entry(name, m.owner)).revision, note: 'Nobody needs it.' }, m.owner)
      map.get(name)!.isOut = true
      return `${name} goes out of the map`
    },
    async back() {
      const name = NAMES.find((each) => map.get(each)?.isOut === true && namesOf('owner', each).every(inMap))
      if (!name) return null
      await m.decide(name, { decision: 'bring_back', revision: (await m.entry(name, m.owner)).revision }, m.owner)
      await m.approve(name)
      map.get(name)!.isOut = false
      return `${name} is back in the map`
    },
    async take() {
      const [who, project] = [one(WRITERS), one(projects)]
      const has = now(project)
      const newer = NAMES.filter((name) => has[name] && stateOf(who, name, has[name]!).startsWith('newer'))
      // mostly something that is there for them, and now and then anything
      const keys = next() < (newer.length > 0 ? 0.5 : 0.05) ? [] : some(next() < 0.8 ? NAMES.filter((name) => counts(who, name)) : NAMES, 3).filter((name) => name !== undefined)
      const expected = takenWith(who, has, keys.length > 0 ? keys : newer)
      const says = `${who} takes ${keys.join(', ') || 'what is newer'} into ${project.title}`
      const how = { entries: keys.map(key), rowsFor: 'role:sales' }
      const effect = StudioTakeEffect.parse(await told(who, project, 'POST', '/company-map/effect', how))
      const conflicts = expected.taken.flatMap((name) => (has[name] ? both(name, has[name]!).map((field) => `${name} ${field}`) : [])).sort()
      const called = ({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`
      expect([says, effect.entries.map(called).sort(), effect.refused.map((each) => `${called(each)} ${each.why}`).sort(), effect.entries.filter(({ inPart }) => inPart).map(called)])
        .toEqual([says, expected.taken, expected.refused, expected.taken.filter((name) => isCut(who, name))])
      expect([says, effect.conflicts.map(({ file, path }) => `${NAMES.find((name) => pathOf(name) === file)} ${path.join('.')}`).sort()]).toEqual([says, conflicts])
      expect([says, effect.entries.filter(({ becomes }) => becomes === 'new').map(called).sort()]).toEqual([says, expected.taken.filter((name) => !has[name])])
      const sources = new Set(expected.taken.flatMap((name) => restsOn(who, name)))
      expect([says, effect.readers.closed.sort()]).toEqual([says, [...sources].filter((source) => ![...people.keys()].every((name) => may(name, source))).map((source) => source.toUpperCase()).sort()])
      if (effect.entries.length === 0) return `${says}, and there is nothing`
      const body = { entries: effect.entries.map(({ kind, id, at, inPart }) => ({ kind, id, at, ...(inPart && { inPart }) })), rowsFor: 'role:sales', base: effect.projectVersion }
      if (expected.refused.length > 0) return `${says}, and not all of it can be taken`
      if (conflicts.length > 0) {
        const refused = await told(who, project, 'POST', '/company-map/take', body, 409)
        expect(refused.error.details).toMatchObject({ reason: 'same_place_changed', total: conflicts.length })
      }
      const decided = effect.conflicts.map(({ file, path, what, nth }) => ({ file, path, what, ...(nth !== undefined && { nth }), take: one(['here', 'map'] as const) }))
      const { version, saved } = await told(who, project, 'POST', '/company-map/take', { ...body, decisions: decided }) as { version: { version: number }; saved: boolean }
      if (saved) wrote(project, () => {})
      expect([says, version.version]).toEqual([says, project.versions.length])
      const copies = now(project)
      for (const name of expected.taken) {
        const text = map.get(name)!.text
        const copy = copies[name]
        if (!copy) { copies[name] = { base: { ...text }, here: { ...text }, parts: partsOf(who, name) }; continue }
        const held = new Set(both(name, copy).filter((field) => decided.some(({ file, path, take }) => file === pathOf(name) && (path[0] ?? '') === field && take === 'here')))
        if (copy.base === null) { if (!held.has('')) Object.assign(copy, { base: { ...text }, here: { ...text } }); continue }
        for (const field of FIELDS) if (!held.has(field) && text[field] !== copy.base[field]) copy.here[field] = text[field]
        copy.base = { ...text }
      }
      return `${says}${decided.length > 0 ? `, and decides ${decided.map(({ file, path, take }) => `${file} ${path.join('.')} ${take}`).join(', ')}` : ''}`
    },
    /** Somebody writes in the file of a copy. */
    async write() {
      const [who, project] = [one(WRITERS), one(projects)]
      const name = one([...Object.keys(now(project)), ''])
      if (!name) return null
      const field = one(FIELDS)
      const isUndone = next() < 0.3
      const text = (isUndone && now(project)[name]!.base?.[field]) || words(null)
      if (text === now(project)[name]!.here[field]) return null
      const content = { ...(await t.file(project.id, name)), [field]: text }
      await t.save(project.id, [{ path: pathOf(name), content: stringify(content) }], [], people.get(who)!)
      wrote(project, (copies) => { copies[name]!.here[field] = text })
      return `${who} writes ${text} as the ${field} of ${name} in ${project.title}`
    },
    /** Somebody writes an entry of their own, which the map can have too. */
    async own() {
      const [who, project, name] = [one(WRITERS), one(projects), one(Object.keys(OWN))]
      if (now(project)[name]) return null
      const text = { title: words(null), description: words(null) }
      await t.save(project.id, [{ path: pathOf(name), content: stringify({ id: key(name).id, ...text, ...OWN[name]!.content, state: 'draft' }) }], [], people.get(who)!)
      wrote(project, (copies) => { copies[name] = { base: null, here: text, parts: [] } })
      return `${who} writes ${name} in ${project.title}: ${text.title}, ${text.description}`
    },
    async drop() {
      const [who, project] = [one(WRITERS), one(projects)]
      const name = one([...Object.keys(now(project)), ''])
      if (!name) return null
      await t.save(project.id, [], [pathOf(name)], people.get(who)!)
      wrote(project, (copies) => { delete copies[name] })
      return `${who} throws ${name} out of ${project.title}`
    },
    async restore() {
      const project = one(projects)
      const version = 1 + Math.floor(next() * project.versions.length)
      if (version === project.versions.length) return null
      const { saved } = await told('editor', project, 'POST', `/versions/${version}/restore`, { base: project.versions.length }) as { saved: boolean }
      if (saved) project.versions.push(structuredClone(project.versions[version - 1]!))
      return `${project.title} goes back to version ${version}`
    },
    /** Somebody gives a copy to the map. The owner takes it over or turns it down, and the admin, who wrote none of it, approves it. */
    async give() {
      const [who, project] = [one(WRITERS), one(projects)]
      const has = now(project)
      const name = one([...Object.keys(has), ''])
      if (!name) return null
      const says = `${who} gives ${name} of ${project.title} to the map`
      const reached = new Set([name])
      for (const at of reached) for (const other of [...ABOUT[at]!.names, ...has[at]!.parts.map((source) => ABOUT[at]!.parts![source]!)]) if (has[other]) reached.add(other)
      const isWhole = (at: string) => has[at]!.parts.length === Object.keys(ABOUT[at]!.parts ?? {}).length
      const becomes = (at: string): string => {
        if (map.has(at)) return !counts(who, at) || isCut(who, at) ? 'taken' : isAlike(has[at]!.here, map.get(at)!.text) && isWhole(at) ? 'same' : 'beside'
        return !ABOUT[at]!.in.every((source) => may(who, source)) ? 'source' : ABOUT[at]!.names.every((other) => counts(who, other) || (has[other] && becomes(other) === 'new')) ? 'new' : 'missing'
      }
      const expected = [...reached].map((at) => `${at} ${becomes(at)}`).filter((each) => each.startsWith(`${name} `) || !/ (same|beside)$/.test(each)).sort()
      const given = StudioGiveEffect.parse(await told(who, project, 'POST', '/company-map/given', { entries: [key(name)] }))
      expect([says, given.entries.map((each) => `${each.kind}/${each.id} ${each.becomes}`).sort()]).toEqual([says, expected])
      const isTaken = expected.some((each) => / (taken|source|missing)$/.test(each))
      // a thing with one part only would take the other part out of the map: that is for a test of its own
      if (!isTaken && !isWhole(name)) return null
      await told(who, project, 'POST', '/company-map/give', { entries: [key(name)], base: project.versions.length }, isTaken ? 409 : 200)
      if (isTaken) return `${says}, and may not`
      if (becomes(name) === 'same') return `${says}, which says so already`
      // what the map did not have is a draft there, and what it names before it
      const fresh = expected.filter((each) => each.endsWith(' new')).map((each) => each.split(' ')[0]!)
      for (const each of NAMES.filter((other) => fresh.includes(other))) {
        await m.approve(each)
        map.set(each, { text: { ...has[each]!.here }, isOut: false, was: [] })
        for (const text of Object.values(has[each]!.here)) saidBy.set(text, each)
      }
      if (fresh.length > 0) return `${says}, which has ${fresh.join(' and ')} from now on`
      const entry = map.get(name)!
      const { revision, content, proposals } = await m.entry(name)
      expect([says, { title: content.title, description: content.description }, proposals.length]).toEqual([says, entry.text, 1])
      if (next() < 0.3) { await m.decide(name, { decision: 'turn_down', revision, proposal: proposals[0]!.digest, note: 'Not like this.' }, m.owner); return `${says}, which does not want it` }
      await m.decide(name, { decision: 'take', revision, proposal: proposals[0]!.digest }, m.owner)
      await m.approve(name)
      entry.was.push(entry.text)
      entry.text = { ...has[name]!.here }
      for (const text of Object.values(entry.text)) saidBy.set(text, name)
      return `${says}, which says now ${entry.text.title}, ${entry.text.description}`
    },
  }

  // ── what everybody sees then ──
  const copiesIn = (has: Copies) => Object.entries(has).filter(([, { base }]) => base !== null)
  const ownIn = (has: Copies) => Object.entries(has).filter(([, { base }]) => base === null)
  async function look(): Promise<void> {
    for (const project of projects) {
      const has = now(project)
      const files = await t.files(project.id)
      const said = Object.fromEntries(NAMES.flatMap((name) => { const text = files.get(pathOf(name)); if (text === undefined) return []; const file = parse(text); return [[name, { title: file.title, description: file.description, parts: Object.keys(file.in ?? {}).sort() }]] }))
      expect([project.title, said]).toEqual([project.title, Object.fromEntries(Object.entries(has).map(([name, { here, parts }]) => [name, { ...here, parts: [...parts].sort() }]))])
      for (const who of people.keys()) {
        const { copies, own, offers } = StudioProjectCompanyMap.parse(await told(who, project, 'GET', '/company-map'))
        expect([who, project.title, copies.map(({ kind, id, state, changed }) => `${kind}/${id} ${state}${changed ? ' changed' : ''}`).sort(), own.map(({ kind, id, inMap }) => `${kind}/${id} ${inMap}`).sort()]).toEqual([who, project.title, copiesIn(has).map(([name, copy]) => `${name} ${stateOf(who, name, copy)}`).sort(), ownIn(has).map(([name]) => `${name} ${counts(who, name)}`).sort()])
        expect([who, offers.filter((offer) => !may(who, offer.key as Source))]).toEqual([who, []])
        const { entries } = StudioMapEntriesPage.parse(await told(who, project, 'GET', '/company-map/entries'))
        expect([who, project.title, entries.map(({ kind, id, title, here }) => `${kind}/${id} ${title} ${here}`).sort()])
          .toEqual([who, project.title, NAMES.filter((name) => counts(who, name)).map((name) => `${name} ${map.get(name)!.text.title} ${has[name] ? (has[name]!.base ? 'copy' : 'own') : 'no'}`).sort()])
      }
    }
    for (const who of people.keys()) {
      const { projects: shown } = StudioMapProjects.parse(await told(who, null, 'GET', '/company-map/projects'))
      const newer = (copies: Copies) => Object.entries(copies).filter(([name, copy]) => stateOf(who, name, copy).startsWith('newer')).length
      expect([who, shown.map(({ project, copies, newer: kinds }) => [project.title, copies, Object.values(kinds).reduce((sum, count) => sum + count, 0)]).sort()])
        .toEqual([who, projects.filter((project) => copiesIn(now(project)).length > 0).map((project) => [project.title, copiesIn(now(project)).length, newer(now(project))]).sort()])
    }
    // who uses an entry of the map, and who is behind
    const name = one(NAMES.filter(inMap))
    const used = await t.uses(name, m.owner)
    const { map: newest } = await t.ofProject(projects[0]!.id, m.owner)
    expect([name, used.filter(({ isBehind, version }) => !isBehind && version?.at !== newest?.at)]).toEqual([name, []])
    const uses = used.map(({ title, isBehind }) => `${title}${isBehind ? ' behind' : ''}`).sort()
    expect([name, uses]).toEqual([name, projects.flatMap((project) => { const base = now(project)[name]?.base; return base ? [`${project.title}${isAlike(base, map.get(name)!.text) ? '' : ' behind'}`] : [] }).sort()])
  }

  const walked: string[] = []
  let doing = ''
  const WAYS = ['right', 'right', 'change', 'change', 'change', 'hand', 'out', 'back', 'back', 'take', 'take', 'take', 'take', 'write', 'write', 'write', 'drop', 'restore', 'give', 'give', 'give', 'own'] as const
  try {
    await look()
    while (walked.length < STEPS) {
      doing = one(WAYS)
      m.w.clock.now += 20_000
      const did = await acts[doing]!()
      if (did === null) continue
      walked.push(did)
      doing = ''
      await look()
    }
  } catch (error) {
    console.error(`Seed ${SEED}, the last steps of ${walked.length}:\n${walked.slice(-Number(process.env.LAST ?? 14)).join('\n')}${doing && `\nand then: ${doing}`}`)
    throw error
  }
}, 900_000)
