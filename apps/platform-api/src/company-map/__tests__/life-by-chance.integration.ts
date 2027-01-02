/**
 * The life of the company map by chance: eight people with different rights on different sources write, change, approve, reject, stop, take out, bring back and go back, in an order that nobody thought
 * of, one after the other and at the same moment. Beside the product stands a small book of the rules (life-rules.ts), written from the guides. After every step both have to say the same: who may do
 * it, what counts from then on, who wrote it and who approved it. And whatever happens, what was refused changed nothing, and a version of before never changes.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyMapEntry, CompanyMapVersions, type CompanyMapKind } from '@nexgile/platform-client'
import { outdate } from '../service.ts'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { companyWorld, from, keyOf, WORDS, type CompanyWorld } from './company-world.ts'
import { MapByRules, No, same, written, type Act, type Content, type Somebody } from './life-rules.ts'

/** `LIFE_SEED` walks one of them again, `LIFE_STEPS` makes them longer. */
const SEED = Number(process.env.LIFE_SEED ?? 20270102)
const STEPS = Number(process.env.LIFE_STEPS ?? 350)

function chanceOf(seed: number) {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const below = (n: number) => Math.floor(next() * n)
  return { is: (share: number) => next() < share, below, one: <T>(list: readonly T[]): T => list[below(list.length)]!, some: <T>(list: readonly T[], n: number): T[] => [...list].map((one) => [next(), one] as const).sort(([a], [b]) => a - b).slice(0, n).map(([, one]) => one) }
}
type Chance = ReturnType<typeof chanceOf>

interface Member extends Somebody { person: Person }
const SOURCES = ['crm', 'hr', 'bank'] as const

let m: CompanyWorld
let people: Member[]
async function prepare(tag: string): Promise<void> {
  m = await companyWorld(tag)
  const more: Record<string, Person> = {}
  for (const [name, role] of [['second', 'editor'], ['third', 'viewer'], ['writer', 'editor'], ['reader', 'viewer']] as const) {
    more[name] = await m.w.signIn(`${name}-${Date.now().toString(36)}@life.test`)
    await addMember(m.w, m.c.orgA.id, more[name], role)
  }
  const { second, third, writer, reader } = more as Record<'second' | 'third' | 'writer' | 'reader', Person>
  await m.give(second, ['company_map.approve'])
  await m.give(third, ['company_map.approve', 'data.ask'])
  await m.give(reader, ['data.ask'])
  await m.takeRights(m.viewer)
  await m.source('CRM', [m.editor, second, third, writer])
  await m.source('HR', [m.editor, third, reader])
  await m.source('Bank', [second, third])
  const who = (name: string, person: Person, writes: boolean, approves: boolean, sources: readonly string[], all = false): Member => ({ name, person, id: person.userId, writes, approves, sources, all })
  people = [
    who('owner', m.owner, true, true, SOURCES, true), who('admin', m.admin, true, true, SOURCES, true), who('editor', m.editor, true, false, ['crm', 'hr']), who('second', second, true, true, ['crm', 'bank']),
    who('third', third, false, true, SOURCES), who('writer', writer, true, false, ['crm']), who('reader', reader, false, false, ['hr']), who('viewer', m.viewer, false, false, []),
  ]
}

// ── what is in it ────────────────────────────────────────────────────────────

let words = 0
/** Words that nobody wrote before. An object says with them in which source it is, so nobody may ever read them who may not ask it. */
function contentFor(key: string, chance: Chance, source?: string): Content {
  const { kind, id } = keyOf(key)
  const common = { ...WORDS[kind](id), id, owner: chance.one(['role:finance-lead', 'role:sales-lead']), valid: { from: '2026-01-01', until: null } }
  const where = source ?? chance.one(SOURCES)
  if (kind === 'object') return { ...common, description: `Words ${++words} zz${where}`, source: from(where, `sales.${id}`), questions: { connection: where, rows: [{ who: 'role:sales', all: true }] } }
  const said = { ...common, title: `${kind} ${id} ${++words}`, source: { kind: 'person', ref: 'The sales team' } }
  if (kind === 'link') { const [one, two] = chance.some(OBJECTS, 2); return { ...said, from: { object: one, fields: ['customer'] }, to: { object: two, fields: ['number'] } } }
  if (kind === 'thing') {
    const parts = chance.some(SOURCES, 1 + chance.below(3))
    return { ...said, in: Object.fromEntries(parts.map((name) => [name, { object: chance.one(OBJECTS), key: 'number' }])), leading: parts[0] }
  }
  return kind === 'number' ? { ...said, object: chance.one(OBJECTS) } : said
}
const OBJECTS = ['invoice', 'customer', 'staff', 'account']
const KEYS = [...OBJECTS.map((id) => `object/${id}`), 'number/turnover', 'number/wages', 'number/balance', 'link/owes', 'link/works-for', 'thing/customer', 'thing/company', 'read/get-invoice', 'action/refund']

// ── what the product says ────────────────────────────────────────────────────

interface Row { key: string; state: string; content: Content; area: string | null; leaving: boolean; counts: boolean; revision: number; about: { writers?: string[]; inUse?: { content: Content }; leaving?: unknown; approvers?: string[] } }
interface TextRow { digest: string; key: string; state: string; content: Content; about: { writers?: string[]; approvers?: string[] } }
const orgId = () => m.c.orgA.id
async function rows(): Promise<{ entries: Map<string, Row>; texts: Map<string, TextRow>; versions: number }> {
  const sql = m.w.t.admin
  const entries = (await sql`select kind || '/' || entry_id as key, state, content, area, leaving, counts, revision, about from company_map_entries where org_id = ${orgId()}`) as unknown as Row[]
  const texts = (await sql`select kind || '/' || entry_id as key, state, content, about, digest from company_map_texts where org_id = ${orgId()} and to_version is null`) as unknown as TextRow[]
  const [head] = (await sql`select version from company_maps where org_id = ${orgId()}`) as unknown as Array<{ version: number }>
  return { entries: new Map(entries.map((one) => [one.key, one])), texts: new Map(texts.map((one) => [one.key, one])), versions: head?.version ?? 0 }
}
/** Every row of the map and of its record, as one number. */
async function everything(): Promise<string> {
  const org = orgId()
  const [row] = (await m.w.t.admin`select md5(concat(
    (select string_agg(x::text, '|' order by x.kind, x.entry_id) from company_map_entries x where org_id = ${org}), (select string_agg(x::text, '|' order by x.kind, x.entry_id, x.from_version) from company_map_texts x where org_id = ${org}),
    (select string_agg(x::text, '|' order by x.version) from company_map_versions x where org_id = ${org}), (select string_agg(x::text, '|' order by x.id) from company_map_decisions x where org_id = ${org}),
    (select x::text from company_maps x where org_id = ${org}), (select count(*) from audit_events where org_id = ${org} and action like 'company_map.%'))) as all`) as unknown as [{ all: string }]
  return row.all
}
/** What counted in each version, as it stands now. */
async function olderVersions(upTo: number): Promise<Map<number, Map<string, Content>>> {
  const texts = (await m.w.t.admin`select kind || '/' || entry_id as key, content, from_version as since, to_version as until from company_map_texts where org_id = ${orgId()}`) as unknown as Array<{ key: string; content: Content; since: number; until: number | null }>
  return new Map(Array.from({ length: upTo }, (_, n) => [n + 1, new Map(texts.filter(({ since, until }) => since <= n + 1 && (until === null || until > n + 1)).map(({ key, content }) => [key, content]))]))
}

const ids = (set: Iterable<string> | undefined): string => [...(set ?? [])].map((id) => people.find((one) => one.id === id)?.name ?? id).sort().join()
/** Where the product and the rules say something else. */
function differences(book: MapByRules, now: Awaited<ReturnType<typeof rows>>): string[] {
  const wrong: string[] = []
  const say = (key: string, what: string, is: unknown, rule: unknown) => { if (written(is) !== written(rule)) wrong.push(`${key}: ${what} is ${written(is)?.slice(0, 300)}, and by the rules ${written(rule)?.slice(0, 300)}`) }
  say('the map', 'entries', [...now.entries.keys()].sort(), [...book.entries.keys()].sort())
  say('the map', 'versions', now.versions, book.versions.length)
  for (const [key, entry] of book.entries) {
    const row = now.entries.get(key)
    if (!row) continue
    say(key, 'state', row.state, entry.isOut ? 'removed' : entry.state)
    say(key, 'revision', row.revision, entry.revision)
    say(key, 'content', row.content, entry.content)
    say(key, 'what counts beside the change', row.about.inUse?.content ?? null, entry.isOut ? (row.about.inUse?.content ?? null) : entry.inUse)
    say(key, 'writers', ids(row.about.writers), ids(entry.writers))
    say(key, 'whether somebody wants it out', [row.leaving, row.about.leaving !== undefined], [entry.leaving, entry.leaving])
    say(key, 'area', row.area, entry.area)
    say(key, 'counts', row.counts, entry.text?.state === 'approved')
    const text = now.texts.get(key)
    say(key, 'the text that counts', text && [text.state, text.content, ids(text.about.writers), ids(text.about.approvers)], entry.text ? [entry.text.state, entry.text.content, ids(entry.text.writers), ids(entry.text.approvers)] : undefined)
  }
  return wrong
}

// ── what somebody does ───────────────────────────────────────────────────────

/** What somebody has on their screen of an entry. */
type Screen = Pick<CompanyMapEntry, 'revision' | 'digest' | 'rejectMeans'>
const look = async (who: Member, key: string): Promise<Screen | null> => {
  const answer = await m.w.call(who.person, 'GET', m.url(`/entries/${key}`))
  return answer.status === 200 ? CompanyMapEntry.parse(answer.body) : null
}
type Answer = Awaited<ReturnType<CompanyWorld['w']['call']>>
/** The request with which the page does it. */
const send = (who: Member, act: Act, digests: ReadonlyMap<string, string>, app: Pick<CompanyWorld['w'], 'call'> = m.w): Promise<Answer> => {
  const post = (path: string, body: unknown) => app.call(who.person, 'POST', m.url(path), body)
  const note = 'By chance'
  switch (act.do) {
    case 'add': return post('/entries', { kind: keyOf(act.key).kind, content: act.content })
    case 'change': return post(`/entries/${act.key}`, { decision: 'change', revision: act.revision, content: act.content })
    case 'approve': case 'take_out': case 'reject': {
      const of = ({ key, revision, ...rest }: (typeof act.keys)[number]) => ({ revision, ...(act.do === 'approve' && { seen: digests.get(key) }), ...rest })
      return act.together ? post('/decisions', { decision: act.do, note, entries: act.keys.map((one) => ({ ...keyOf(one.key), ...of(one) })) }) : post(`/entries/${act.keys[0]!.key}`, { decision: act.do, note, ...of(act.keys[0]!) })
    }
    case 'stop': case 'want_out': case 'keep': return post(`/entries/${act.key}`, { decision: act.do, revision: act.revision, note })
    case 'bring_back': return post(`/entries/${act.key}`, { decision: 'bring_back', revision: act.revision })
    case 'area': return post(`/entries/${act.key}`, { decision: 'area', revision: act.revision, area: act.area })
    case 'program': return app === m.w ? lookedAt(act.keys) : Promise.reject(new Error('no person is a program'))
    case 'people': return app.call(who.person, 'PATCH', m.url(), { peopleForFinal: act.people })
    case 'back': return post('/versions/back', { to: act.to, seen: act.seen, note, ...(act.keys && { entries: act.keys.map(keyOf) }) })
  }
}

/** The daily look at the sources found that these are not as they say any more. */
async function lookedAt(keys: readonly string[]): Promise<Answer> {
  const { texts } = await rows()
  const entries = keys.flatMap((key) => { const text = texts.get(key); return text ? [{ key: keyOf(key), digest: text.digest, reason: 'A field is not there any more.' }] : [] })
  const { version } = await m.inA((tx) => outdate({ audit: m.w.deps.auditSink, now: m.w.deps.now }, tx, { audit: { type: 'system', id: null }, meta: { requestId: null, ip: null, userAgent: null } }, { from: 'watch', entries }))
  const [made] = (await m.w.t.admin`select made_at as at from company_map_versions where org_id = ${orgId()} and version = ${version ?? 0}`) as unknown as Array<{ at: Date }>
  return { status: 200, body: { version: made ? { at: made.at.toISOString() } : null }, text: '' } as Answer
}

const WAYS = ['program', 'change', 'change', 'change', 'change', 'approve', 'approve', 'approve', 'approve', 'approve', 'approve', 'reject', 'stop', 'take_out', 'want_out', 'keep', 'bring_back', 'bring_back', 'area', 'back', 'people'] as const
/** Something that somebody could do next, as they see the map. `seen`: what they have on their screen, which can be old. */
async function nextAct(chance: Chance, who: Member, book: MapByRules, seen: Map<string, Screen>): Promise<{ act: Act; digests: Map<string, string> } | null> {
  const fresh = async (key: string): Promise<Screen> => {
    const old = seen.get(`${who.name} ${key}`)
    if (old && chance.is(0.15)) return old
    const now = await look(who, key)
    // whoever does not see it tries with a number that could be right
    if (!now) return { revision: book.entries.get(key)?.revision ?? 1, digest: `sha256:${'0'.repeat(64)}`, rejectMeans: 'out' }
    seen.set(`${who.name} ${key}`, now)
    return now
  }
  if (chance.is(0.03)) { const key = chance.is(0.5) ? chance.one(KEYS) : `object/new-${++words}`; return { act: { do: 'add', key, content: contentFor(key, chance) }, digests: new Map() } }
  const key = chance.one(KEYS)
  const way = chance.one(WAYS)
  const digests = new Map<string, string>()
  const keys = async (n: number) => {
    const found: Array<{ key: string; revision: number; means: 'back' | 'out' }> = []
    for (const one of n === 1 ? [key] : chance.some(KEYS, n)) { const screen = await fresh(one); digests.set(one, screen.digest); found.push({ key: one, revision: screen.revision, means: screen.rejectMeans }) }
    return found
  }
  switch (way) {
    case 'program': return who.all && chance.is(0.5) ? { act: { do: 'program', keys: chance.some(KEYS, 3) }, digests } : null
    case 'people': return chance.is(0.3) && who.all ? { act: { do: 'people', people: 1 + chance.below(3) }, digests } : null
    case 'back': {
      const versions = CompanyMapVersions.safeParse((await m.w.call(who.person, 'GET', m.url('/versions?limit=30'))).body)
      const list = versions.data?.versions ?? []
      if (list.length === 0) return null
      const seen = (chance.is(0.1) ? chance.one(list) : list[0]!).version.at
      return { act: { do: 'back', to: chance.one(list).version.at, seen, isOld: seen !== list[0]!.version.at, keys: chance.is(0.6) ? chance.some(KEYS, 1 + chance.below(3)) : null }, digests }
    }
    case 'approve': case 'take_out': case 'reject': {
      const n = chance.is(0.75) ? 1 : 2 + chance.below(2)
      const found = await keys(n)
      return { act: way === 'reject' ? { do: way, together: n > 1, keys: found } : { do: way, together: n > 1, keys: found.map(({ means: _means, ...one }) => one) }, digests }
    }
    case 'change': {
      const { revision } = await fresh(key)
      // now and then somebody writes again what counts, or what counted once
      const before = chance.is(0.15) ? chance.one(book.versions.flatMap(({ texts }) => { const text = texts.get(key); return text ? [text.content] : [] })) : undefined
      const old = book.entries.get(key)?.content
      return { act: { do: 'change', key, revision, content: before ?? contentFor(key, chance, chance.is(0.85) ? ((old?.source as Content | undefined)?.ref as string | undefined) : undefined) }, digests }
    }
    case 'area': return { act: { do: way, key, revision: (await fresh(key)).revision, area: `Area ${++words}` }, digests }
    default: return { act: { do: way, key, revision: (await fresh(key)).revision }, digests }
  }
}

const REFUSED = new Set([400, 403, 404, 409, 422])
const wordsFor = (who: Member, act: Act): string => `${who.name}: ${written('content' in act ? { ...act, content: [act.content.title, act.content.description, act.content.object ?? [act.content.from, act.content.to]] } : act).slice(0, 260)}`

/** What each person gets of the map, held against the rules: which entries are there, in which state, and no word of a source that they may not ask. */
async function views(book: MapByRules): Promise<string[]> {
  const wrong: string[] = []
  for (const who of people) {
    const answers = await Promise.all(['?state=all&limit=100', '?state=removed&limit=100', '/versions?limit=30', '/versions/changes?limit=100'].map((query) => m.w.call(who.person, 'GET', m.url(query))))
    const [all, out] = answers.map(({ body }) => ((body.entries ?? []) as Array<{ kind: CompanyMapKind; id: string; state: string; counts: boolean }>).map(({ kind, id, state, counts }) => `${kind}/${id} ${state} ${counts}`).sort())
    const expected = [...book.entries].flatMap(([key, entry]) => {
      const counts = entry.text?.state === 'approved'
      if (book.seesEntry(who, key)) return entry.isOut ? [] : [`${key} ${entry.state} ${counts}`]
      return book.seesText(who, key) ? [`${key} ${entry.text!.state} ${counts}`] : []
    }).sort()
    const against = (is: readonly string[], rule: readonly string[], what: string) => {
      const [more, less] = [is.filter((one) => !rule.includes(one)), rule.filter((one) => !is.includes(one))]
      if (more.length + less.length > 0) wrong.push(`${who.name} gets ${what} ${written(more)} against the rules, and does not get ${written(less)}`)
    }
    against(all!, expected, 'of what is there')
    const removed = [...book.entries].flatMap(([key, entry]) => (entry.isOut && book.seesEntry(who, key) ? [`${key} removed false`] : [])).sort()
    against(out!, removed, 'of what is out')
    const [versions, said] = [[] as string[], new Map<string, string>()]
    for (let before = ''; ;) {
      const page = CompanyMapVersions.parse((await m.w.call(who.person, 'GET', m.url(`/versions?limit=30${before}`))).body)
      versions.push(...page.versions.map(({ version }) => version.at))
      for (const { version, entries, made } of page.versions) said.set(version.at, `${made} of ${entries.map(({ kind, id, became }) => `${kind}/${id} (${became})`).join()}`)
      if (!page.next) break
      before = `&before=${encodeURIComponent(page.next)}`
    }
    against(versions, book.versionsFor(who), 'of the versions')
    for (const one of versions) if (!book.versionsFor(who).includes(one)) wrong.push(`${one} is ${said.get(one)}, where the rules have ${book.changedIn(one)}`)
    const pages = await Promise.all(KEYS.flatMap((key) => [`/entries/${key}`, `/entries/${key}/history`, `/versions/entry?entry=${key}&at=${encodeURIComponent(book.versions.at(-1)?.at ?? new Date().toISOString())}`]).map((path) => m.w.call(who.person, 'GET', m.url(path))))
    for (const source of SOURCES) if (!who.sources.includes(source)) for (const { text } of [...answers, ...pages]) if (text.includes(`zz${source}`)) wrong.push(`${who.name} reads words about ${source}: ${text.slice(Math.max(0, text.indexOf(`zz${source}`) - 200), text.indexOf(`zz${source}`) + 20)}`)
    for (const key of KEYS) {
      if (!key.startsWith('thing/') || !book.seesEntry(who, key)) continue
      const { body, text } = pages[KEYS.indexOf(key) * 3]!
      const { parts, more } = book.page(who, key)
      if (!same([Object.keys((body.content as { in?: object }).in ?? {}).sort(), body.more], [parts, more])) wrong.push(`${who.name} reads of ${key} ${text.slice(0, 300)}, and by the rules ${written([parts, more])}`)
      // what somebody said when they decided can be about the part that is not for them
      if (more && (text + pages[KEYS.indexOf(key) * 3 + 1]!.text).includes('By chance')) wrong.push(`${who.name} reads what people said about ${key}`)
    }
  }
  return wrong
}

/** The owner begins with something of everything, so that there is something to decide. */
async function begun(chance: Chance): Promise<MapByRules> {
  const book = new MapByRules()
  for (const key of KEYS) {
    const act: Act = { do: 'add', key, content: contentFor(key, chance) }
    expect((await send(people[0]!, act, new Map())).status).toBe(201)
    book.act(people[0]!, act, '')
  }
  return book
}
const versionIn = ({ body }: Answer): string => ((body?.version ?? null) as { at: string } | null)?.at ?? ''
const inOrder = (texts: ReadonlyMap<string, unknown>): string => written([...texts].sort(([a], [b]) => (a < b ? -1 : 1)))
/** What counted in each version is what the rules say of it, to the letter. */
async function expectOlderVersions(book: MapByRules): Promise<void> {
  const older = await olderVersions(book.versions.length)
  for (const [index, { texts }] of book.versions.entries()) expect([index + 1, inOrder(older.get(index + 1)!)]).toEqual([index + 1, inOrder(new Map([...texts].map(([key, { content }]) => [key, content])))])
}

describe('one after the other', () => {
  beforeAll(() => prepare('life'), 120_000)
  afterAll(async () => { await m?.w.close() }, 60_000)

  test('the product does what the rules say, a refusal changes nothing, and no version of before changes', async () => {
    const chance = chanceOf(SEED)
    const book = await begun(chance)
    const seen = new Map<string, Screen>()
    const told: Record<string, number> = {}
    const wrong: string[] = []
    const walked: string[] = []
    let before = await everything()
    for (let step = 0; step < STEPS && wrong.length === 0; step++) {
      const who = chance.is(0.9) ? chance.one(people.filter(({ writes, approves }) => writes || approves)) : chance.one(people)
      m.w.clock.now += 1_000
      const next = await nextAct(chance, who, book, seen)
      if (!next) continue
      const answer = await send(who, next.act, next.digests)
      const isDone = answer.status < 300
      const now = await everything()
      let why: string | null = null
      try { book.act(who, next.act, versionIn(answer)) } catch (error) { if (!(error instanceof No)) throw error; why = error.message }
      walked.push(`${step} ${wordsFor(who, next.act)} → ${answer.status} ${isDone ? '' : (answer.body?.error?.details?.reason ?? answer.body?.error?.code)}${why === null ? '' : ` (${why})`}`)
      told[`${next.act.do} ${why ?? 'done'}`] = (told[`${next.act.do} ${why ?? 'done'}`] ?? 0) + 1
      if (isDone !== (why === null)) wrong.push(`the answer is ${answer.status} ${answer.text.slice(0, 300)}, and by the rules ${why ?? 'it is done'}`)
      else if (!isDone && !REFUSED.has(answer.status)) wrong.push(`refused with ${answer.status} ${answer.text.slice(0, 300)}`)
      else if (!isDone && now !== before) wrong.push('it was refused, and something changed')
      else if (isDone) wrong.push(...differences(book, await rows()))
      if (wrong.length === 0 && step % 25 === 24) wrong.push(...(await views(book)))
      before = now
    }
    console.info(Object.entries(told).sort(([a], [b]) => (a < b ? -1 : 1)).map(([what, n]) => `${what}: ${n}`).join(', '))
    expect({ wrong, ...(wrong.length > 0 && { seed: SEED, last: walked.slice(-12) }) }).toEqual({ wrong: [] })
    await expectOlderVersions(book)
    expect(await views(book)).toEqual([])
  }, 300_000)
})

describe('at the same moment', () => {
  beforeAll(() => prepare('crowd'), 120_000)
  afterAll(async () => { await m?.w.close() }, 60_000)

  test('everybody at once, on two servers: what was done can be told as one thing after the other, and nothing else is there', async () => {
    const chance = chanceOf(SEED + 1)
    const book = await begun(chance)
    const servers = [m.w, m.w.app()]
    const seen = new Map<string, Screen>()
    /** What each person was told that it is done, in the order in which they did it. A program has no name. */
    const done = new Map<string | null, Array<{ who: Member; act: Act; at: string }>>()
    const wrong: string[] = []
    let refused = 0
    const work = async (who: Member) => {
      for (let n = 0; n < Math.ceil(STEPS / 8); n++) {
        const next = await nextAct(chance, who, book, seen)
        if (!next || next.act.do === 'people') continue
        m.w.clock.now += 1_000
        const { act } = next
        const answer = await send(who, act, next.digests, act.do === 'program' ? m.w : servers[n % 2])
        if (answer.status >= 300) { refused++; if (!REFUSED.has(answer.status)) wrong.push(`${wordsFor(who, act)} is answered with ${answer.status} ${answer.text.slice(0, 300)}`); continue }
        // it said so already, or everything was as it was then: nothing was decided
        const isNothing = act.do === 'change' || act.do === 'want_out' ? (answer.body.entry as CompanyMapEntry).revision === act.revision : (act.do === 'back' || act.do === 'program') && versionIn(answer) === ''
        const by = act.do === 'program' ? null : who.id
        if (!isNothing) done.set(by, [...(done.get(by) ?? []), { who, act: act.do === 'back' ? { ...act, isOld: false } : act, at: versionIn(answer) }])
      }
    }
    await Promise.all(people.map(work))
    expect(wrong).toEqual([])
    // the record says in which order it happened
    const order = (await m.w.t.admin`select changed::int as n, person_id as by, decided_at as at from company_map_decisions where org_id = ${orgId()} group by changed, person_id, decided_at order by changed offset ${KEYS.length}`) as unknown as Array<{ n: number; by: string | null; at: Date }>
    expect(order.length).toBe([...done.values()].flat().length)
    for (const { by, at: when } of order) {
      const mine = done.get(by)!
      // two people can send the program at the same moment, and it has one name: what it did is known by its time
      const { who, act, at } = mine.splice(by === null ? mine.findIndex((one) => one.at === when.toISOString()) : 0, 1)[0]!
      try { book.act(who, act, at) } catch (error) { if (!(error instanceof No)) throw error; wrong.push(`${wordsFor(who, act)} was done, and by the rules ${error.message}`) }
    }
    console.info(`${order.length} decisions of ${people.length} people at once, ${refused} refused, ${book.versions.length} versions`)
    expect([...wrong, ...differences(book, await rows()), ...(await views(book))]).toEqual([])
    await expectOlderVersions(book)
  }, 300_000)
})
