/**
 * The home of the company map in a repository (USE-9, PRV-6), by chance: people write on the page and decide there, others write in the files, add some, delete some and move them, merge the pull request of the
 * platform, close it, push onto its branch or choose the home anew, in any order, while the platform looks now and then. What has to come of it is written here a second time, out of the guide (docs/cloud/company-map-as-code.md):
 *
 * - Nothing counts because of a file. What counts changes when a person approves it, and not otherwise.
 * - Words that somebody wrote in the repository wait for a person. They are never written over before somebody decided, and never forgotten.
 * - Everything else is brought by one pull request, which can be merged as it is, and keeps the remarks of people.
 * - Once everybody has decided and it is merged, both say the same.
 *
 * `HOME_SEED` walks one of them again, `HOME_STEPS` makes it longer.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { smallMap } from '../../__tests__/files-world.ts'
import { homeWorld, REPO, type HomeWorld } from './home-world.ts'

const SEED = Number(process.env.HOME_SEED ?? 20270102)
const STEPS = Number(process.env.HOME_STEPS ?? 60)
const HEAD = 'company-map.yaml'
const OURS = 'nexgile/company-map'

/** The first four are there from the beginning. */
const FILES: Readonly<Record<string, string>> = {
  'word/client': 'ontology/words/client', 'number/turnover': 'ontology/numbers/turnover', 'thing/customer': 'ontology/things/customer', 'number/in-stock': 'ontology/numbers/in-stock',
  'number/parcels': 'ontology/numbers/parcels', 'number/letters': 'ontology/numbers/letters', 'word/parcel': 'ontology/words/parcel',
}
const NAMES = Object.keys(FILES)
const isNew = (name: string): boolean => NAMES.indexOf(name) > 3
/** None names one of the others: a file that names an entry that somebody took out is a mistake, and nothing goes on until somebody has repaired it (home-breaks.integration.ts). */
const contentOf = (name: string, words: string): Record<string, unknown> => {
  const ours = { id: name.split('/')[1], title: `New ${name.split('/')[1]}`, description: words, source: { kind: 'database', ref: 'crm' }, owner: 'role:sales-lead', valid: { from: '2026-05-01', until: null } }
  return name.startsWith('word/') ? ours : { ...ours, object: 'invoice', formula: 'count()' }
}
const fileOf = (name: string, words: string): string => {
  const { source: _source, valid: _valid, ...rest } = contentOf(name, words)
  return `${Object.entries(rest).map(([field, value]) => `${field}: ${value}\n`).join('')}source: { kind: database, ref: crm }\nvalid: { from: 2026-05-01, until: null }\n`
}
const wordsIn = (text: string | undefined): string | null => (text === undefined ? null : /^description: (.*)$/m.exec(text)?.[1] ?? '')
const remarksIn = (text: string | undefined): string[] => (text ?? '').split('\n').filter((line) => line.startsWith('# R'))

/** What files say, in whatever order, and by either of the two endings. */
const saying = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([path, text]) => [path.replace(/\.yml$/, '.yaml'), Bun.YAML.parse(text)]))

let h: HomeWorld
beforeAll(async () => {
  h = await homeWorld('homechance')
  await smallMap(h)
  for (const name of NAMES) if (!isNew(name)) await h.approved(name, { description: `First words of ${name.split('/')[1]}`, stands_for: undefined })
  await h.inStep()
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)

/** The same numbers for the same seed, on every machine. */
function chance(seed: number) {
  let state = seed >>> 0
  const next = (): number => { state = (state + 0x6d2b79f5) >>> 0; let n = state; n = Math.imul(n ^ (n >>> 15), n | 1); n ^= n + Math.imul(n ^ (n >>> 7), n | 61); return ((n ^ (n >>> 14)) >>> 0) / 4294967296 }
  const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  return { next, one, some: <T>(of: readonly T[], most: number): T[] => [...new Set(Array.from({ length: 1 + Math.floor(next() * most) }, () => one(of)))] }
}

test(`${STEPS} steps with seed ${SEED}: nothing counts without a person, nothing that somebody wrote is lost, and in the end both say the same`, async () => {
  const { next, one, some } = chance(SEED)
  const sql = h.w.t.admin
  /** The words that people approved last. They stand in the files also while somebody has stopped the entry. */
  const counts = new Map<string, string>(NAMES.filter((name) => !isNew(name)).map((name) => [name, `First words of ${name.split('/')[1]}`]))
  const used = new Map<string, string[]>(NAMES.map((name) => [name, counts.has(name) ? [counts.get(name)!] : []]))
  /** New words that somebody wrote in the repository, and on which nobody has decided. */
  const asked = new Map<string, string>()
  /** Taken out by a person: only a person brings it back. */
  const isOut = new Set<string>()
  /** New words that somebody wrote there meanwhile. They wait from the moment on in which the entry is back. */
  const unheard = new Map<string, string>()
  const wrote = (name: string, said: string | null): void => {
    for (const all of [asked, unheard]) all.delete(name)
    if (said !== null) (isOut.has(name) ? unheard : asked).set(name, said)
  }
  const decided = (name: string): void => { asked.delete(name); if (!isOut.has(name) && unheard.has(name)) { asked.set(name, unheard.get(name)!); unheard.delete(name) } }
  /** The files as the map wrote them. */
  const first = h.folder()
  const told: string[] = []
  let count = 0
  const words = (name: string, side: string): { said: string; isFresh: boolean } => {
    if (next() < 0.3 && used.get(name)!.length > 0) return { said: one(used.get(name)!), isFresh: false }
    const said = `${side} ${++count}`
    used.get(name)!.push(said)
    return { said, isFresh: true }
  }
  const pathIn = (files: Record<string, string>, name: string): string | undefined => [`${FILES[name]}.yaml`, `${FILES[name]}.yml`].find((path) => path in files)
  const textIn = (files: Record<string, string>, name: string): string | undefined => { const path = pathIn(files, name); return path === undefined ? undefined : files[path] }
  const entryOf = async (name: string): Promise<CompanyMapEntry | null> => {
    const answer = await h.w.call(h.admin, 'GET', h.url(`/entries/${name}`))
    expect([200, 404]).toContain(answer.status)
    const entry = answer.status === 200 ? (answer.body as CompanyMapEntry) : null
    return entry?.state === 'removed' ? null : entry
  }
  /** Pull requests of a home that somebody chose before: they stay open, and nobody brings them up to date any more. */
  const left = new Set<number>()
  /** Their files had gone from the home before: they wait for a person all the same, and the new home gets them like every entry without a file. */
  const forgotten = new Set<string>()
  const ours = () => h.open().filter(({ head, number }) => head.startsWith(OURS) && !left.has(number))

  // ── what people do on the page ──
  async function decide(name: string): Promise<string> {
    const entry = await entryOf(name)
    h.w.clock.now += 20_000
    const [kind, id] = name.split('/') as [string, string]
    if (!entry) {
      const [row] = (await sql`select revision::int as n, state from company_map_entries where org_id = ${h.A} and kind = ${kind} and entry_id = ${id}`) as Array<{ n: number; state: string }>
      if (row) { await h.decide(name, { decision: 'bring_back', revision: row.n }, h.admin); isOut.delete(name); return 'bring_back' }
      const { said } = words(name, 'Page')
      const made = await h.w.call(h.admin, 'POST', h.url('/entries'), { kind, content: contentOf(name, said) })
      expect([made.status, made.text.slice(0, 400)]).toEqual([201, expect.any(String)])
      return `write "${said}"`
    }
    const { revision, content, proposals, leave, state } = entry
    const isDraft = state !== 'approved'
    const change = async (): Promise<string> => { const { said } = words(name, 'Page'); await h.decide(name, { decision: 'change', content: { ...content, description: said }, revision }, h.admin); return `change to "${said}"` }
    const ways: Array<() => Promise<string>> = [
      change,
      async () => { const area = one(['Sales', 'Finance', null]); await h.decide(name, { decision: 'area', area, revision }, h.owner); return `area ${area}` },
      ...(state === 'approved' ? [async () => { await h.decide(name, { decision: 'stop', note: 'Not now.', revision }, h.owner); return 'stop' }] : []),
      async () => { await h.decide(name, { decision: 'take_out', revision }, h.owner); counts.delete(name); isOut.add(name); return 'take_out' },
    ]
    const approve = async (): Promise<string> => { await h.approve(name, h.owner); counts.set(name, content.description as string); return `approve "${content.description}"` }
    if (isDraft) ways.push(approve, approve, approve, approve, async () => { await h.decide(name, { decision: 'reject', note: 'No.', means: entry.rejectMeans, revision }, h.owner); if (entry.rejectMeans === 'out') { isOut.add(name); counts.delete(name) } return `reject (${entry.rejectMeans})` })
    if (leave) { ways.push(...Array.from({ length: 4 }, () => async () => { await h.decide(name, { decision: 'keep', revision }, h.owner); return 'keep' })) }
    for (const { digest } of proposals) {
      ways.push(async () => { await h.decide(name, { decision: 'take', proposal: digest, revision }, h.admin); return 'take' }, async () => { await h.decide(name, { decision: 'turn_down', proposal: digest, revision }, h.admin); return 'turn_down' })
      ways.push(ways.at(-2)!, ways.at(-1)!)
    }
    return one(ways)()
  }

  // ── what people do in the repository ──
  async function write(ref?: string): Promise<string> {
    const files = h.folder(ref)
    const changes: Record<string, string | null> = {}
    const did: string[] = []
    for (const name of some(NAMES, 3)) {
      const path = pathIn(files, name)
      if (path === undefined) {
        const { said, isFresh } = words(name, 'Repo')
        changes[`${FILES[name]}.yaml`] = first[`${FILES[name]}.yaml`]?.replace(/^description: .*$/m, `description: ${said}`) ?? fileOf(name, said)
        if (!ref) wrote(name, isFresh ? said : null)
        did.push(`${name} new "${said}"`)
        continue
      }
      const how = next()
      if (how < 0.15 && !ref) { changes[path] = null; wrote(name, null); did.push(`${name} deleted`) }
      else if (how < 0.25) { changes[path] = `# R${++count}\n${files[path]}`; did.push(`${name} remark`) }
      else if (how < 0.35) { const other = path.endsWith('.yml') ? path.replace(/\.yml$/, '.yaml') : path.replace(/\.yaml$/, '.yml'); changes[path] = null; changes[other] = files[path]!; did.push(`${name} moved`) }
      else {
        const { said, isFresh } = words(name, ref ? 'Branch' : 'Repo')
        changes[path] = files[path]!.replace(/^description: .*$/m, `description: ${said}`)
        if (!ref) wrote(name, isFresh ? said : null)
        did.push(`${name} "${said}"`)
      }
    }
    await h.push(changes, ref ? { branch: ref } : {})
    return `${ref ? 'push onto the pull request' : 'push'}: ${did.join(', ')}`
  }

  /** Merging brings what stands there, and words of people with it. */
  async function merge(mustWork: boolean): Promise<string> {
    const [pull] = mustWork ? ours() : h.open()
    if (!pull) return 'nothing to merge'
    const [before, method] = [h.folder(), one(['merge', 'squash'] as const)]
    try { await h.merge(pull.number, method) } catch (error) { if (mustWork) throw error; if (left.has(pull.number)) await h.close(pull.number); return `merge ${pull.number} did not go: ${(error as Error).message.slice(0, 80)}` }
    const after = h.folder()
    for (const name of NAMES) {
      const [was, is] = [wordsIn(textIn(before, name)), wordsIn(textIn(after, name))]
      if (was === is) continue
      if (is?.startsWith('Branch') && is !== counts.get(name) && used.get(name)!.filter((said) => said === is).length === 1 && !branchSaid.has(is)) { wrote(name, is); branchSaid.add(is) } else wrote(name, null)
    }
    return `${method} ${pull.number}`
  }
  const branchSaid = new Set<string>()
  function mergedInto(main: Record<string, string>, head: string): Record<string, string> {
    const [its, before] = [h.folder(head), h.folder(h.person.git(['merge-base', 'main', head]).trim())]
    const on = { ...main }
    for (const path of new Set([...Object.keys(its), ...Object.keys(before)])) { if (its[path] === before[path]) continue; if (its[path] === undefined) delete on[path]; else on[path] = its[path] }
    return on
  }

  // ── what has to be so ──
  async function countsAsApproved(): Promise<Record<string, string>> {
    const out = await h.out()
    expect(Object.fromEntries(NAMES.map((name) => [name, wordsIn(textIn(out, name))]))).toEqual(Object.fromEntries(NAMES.map((name) => [name, counts.get(name) ?? null])))
    return out
  }
  async function settled(): Promise<void> {
    await h.later()
    const out = await countsAsApproved()
    const { problem, waits, request } = await h.shown()
    expect(problem).toBeNull()
    const open = ours()
    expect(open.length).toBeLessThanOrEqual(1)
    const main = h.folder()
    /** As it is once that is merged: a file that it does not change is as in the repository, also where it was begun before the last push. */
    const on = open[0] ? mergedInto(main, open[0].head) : main
    const isTheirs = request?.isTakenOver === true && request.state === 'open'
    const isRefused = request?.state === 'closed'
    const waiting: string[] = []
    const all: object[] = []
    for (const name of NAMES) {
      const entry = await entryOf(name)
      if (!entry?.leave) forgotten.delete(name)
      const [there, its, counted] = [wordsIn(textIn(main, name)), wordsIn(textIn(on, name)), counts.get(name) ?? null]
      const after = (entry?.proposals ?? []).flatMap(({ changes }) => changes.filter(({ path }) => path.join('.') === 'description').map((change) => (change as { after?: unknown }).after))
      const isDraft = entry !== null && entry.state !== 'approved'
      const isOpen = entry !== null && ((entry.leave?.byCode === true && !forgotten.has(name)) || (isDraft && entry.inCode !== null && entry.content.description === there && there !== counted) || (there !== null && after.includes(there)))
      if (isOpen) waiting.push(name)
      const said = { name, there, its, counted, state: entry?.state ?? 'not there', after, isOpen }
      all.push({ ...said, page: entry?.content.description })
      // what somebody wrote there is known, and waits
      if (asked.has(name) && asked.get(name) !== counted) expect({ ...said, asked: asked.get(name) }).toMatchObject({ there: asked.get(name), isOpen: true })
      if (!isTheirs) {
        // no pull request writes over it
        if (isOpen) expect(said).toMatchObject({ its: there })
        // nothing else than the two ever stands there
        expect({ ...said, either: [there, counted].includes(its) }).toMatchObject({ either: true })
        // the rest is on its way, or somebody did not want it
        const isCalm = entry === null ? true : !isDraft && entry.leave === null && entry.proposals.length === 0
        if (isCalm && !isRefused) expect(said).toMatchObject({ its: counted })
        const kept = remarksIn(textIn(main, name))
        if (its !== null) expect({ ...said, remarks: remarksIn(textIn(on, name)) }).toMatchObject({ remarks: kept })
      }
    }
    expect({ waits, all }).toEqual({ waits: waiting.length, all })
    expect(Object.keys(out)).toContain(HEAD)
    if (next() < 0.25) {
      // nobody did anything, so nothing happens
      const before = [h.pulls().length, h.gh.state.sha(REPO, open[0]?.head ?? 'main'), await h.writes()]
      await h.later(16)
      expect([h.pulls().length, h.gh.state.sha(REPO, open[0]?.head ?? 'main'), await h.writes()]).toEqual(before)
    }
  }

  const step = async (): Promise<void> => {
    const how = next()
    if (how < 0.4) { const name = one(NAMES); const did = await decide(name); decided(name); told.push(`page ${name}: ${did}`) }
    else if (how < 0.65) told.push(await write())
    else if (how < 0.75) told.push(await merge(false))
    else if (how < 0.8) { const [pull] = ours(); if (pull) { await h.close(pull.number); told.push(`close ${pull.number}`) } }
    else if (how < 0.84) { const [pull] = ours(); if (pull) told.push(await write(pull.head)) }
    else if (how < 0.87) {
      // the same place, and nothing is known any more of what came before
      for (const { number } of ours()) left.add(number)
      for (const name of NAMES) if ((await entryOf(name))?.leave) forgotten.add(name)
      expect((await h.w.call(h.admin, 'DELETE', h.home())).status).toBe(200)
      expect((await h.choose()).status).toBe(200)
      told.push('chosen anew')
    } else if (how < 0.9) { expect((await h.w.call(h.admin, 'POST', h.home('/look'))).status).toBe(200); told.push('look') }
    else { await h.work(); told.push('work') }
    await countsAsApproved()
  }
  try {
    for (let at = 0; at < STEPS; at++) {
      await step()
      if (next() < 0.35) { told.push('— settled'); await settled(); if (next() < 0.3) told.push(`${await merge((await h.shown()).request?.isTakenOver !== true)}, at once`) }
    }
    // in the end somebody decides on everything, and merges what comes of it
    told.push('— the end')
    for (let round = 0; round < 8; round++) {
      await settled()
      for (const name of NAMES) {
        for (let tries = 0; tries < 12; tries++) {
          const entry = await entryOf(name)
          const isDraft = entry !== null && entry.state !== 'approved'
          if (!entry || (!isDraft && !entry.leave && entry.proposals.length === 0)) break
          const did = await decide(name)
          decided(name)
          told.push(`page ${name}: ${did}`)
        }
      }
      await h.later()
      expect((await h.w.call(h.admin, 'POST', h.home('/look'))).status).toBe(200)
      await h.work()
      for (const _ of h.open()) { told.push(await merge(false)); await h.work() }
      await h.later()
      if (h.open().length === 0 && (await h.shown()).waits === 0 && Bun.deepEquals(saying(h.folder()), saying(await h.out()))) break
    }
    expect(h.open()).toEqual([])
    expect(saying(h.folder())).toEqual(saying(await h.out()))
    expect(await h.shown()).toMatchObject({ waits: 0, problem: null })
  } catch (error) {
    console.info(told.slice(-40).join('\n'))
    throw error
  }
}, 1_200_000)
