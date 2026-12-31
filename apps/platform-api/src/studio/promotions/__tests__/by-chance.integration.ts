/**
 * BLD-9: 300 times one branch is brought into another by chance, among changes, new branches and what somebody brings back, by three people on five branches.
 * After each one the target has to have every change that belongs there, once, and nothing else. What belongs there is told by a list of what happened, not by
 * the service: each change writes a line of its own, or takes one away. Beside that all of them write the same few places, and a person decides there, whose words then stand.
 * `SEED=<n>` repeats a run.
 *
 * Run by `bun run test:platform studio/promotions/__tests__/by-chance` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioPromotion } from '@nexgile/platform-client'
import { parse } from 'yaml'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { BranchHistory, type Edge } from '../history.ts'
import { decide, promotionsWorld } from './promotions-world.ts'

setDefaultTimeout(300_000)
const TIMES = Number(process.env.TIMES ?? 300)
const BRANCHES = 5
const FILES = ['agents/a.yaml', 'agents/b.yaml', 'workflows/c.yaml', 'ontology/rules/d.yaml']
const seed = Number(process.env.SEED ?? Date.now() % 1_000_000)

let s: AccessWorld
let p: ReturnType<typeof promotionsWorld>
let people: Person[]
beforeAll(async () => {
  s = await accessWorld('promotions-by-chance')
  const { owner, admin, editor } = s.c.members.A
  people = [owner, admin, editor]
  p = promotionsWorld(s, editor)
}, 180_000)
afterAll(async () => {
  closePackageReading()
  await s?.close()
}, 60_000)

/** mulberry32 */
let state = seed
const chance = (): number => {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}
const below = (n: number): number => Math.floor(chance() * n)
const one = <T>(of: readonly T[]): T => of[below(of.length)]!

/** A file: a named thing for every change that wrote into it, and one place that they all write. */
interface Said {
  shared: number
  lines: Record<string, { by: number }>
}
const text = (path: string, { shared, lines }: Said): string =>
  `# ${path}\nid: ${path.replace(/^.*\/|\.yaml$/g, '')}\nshared: ${shared}\nlines:\n  begin:\n    by: 0\n${Object.entries(lines).filter(([name]) => name !== 'begin').map(([name, { by }]) => `  ${name}:\n    by: ${by}\n`).join('')}`

test(`${TIMES} times one branch comes into another: no change is lost, none comes twice, none comes from elsewhere (seed ${seed})`, async () => {
  const main = await s.project('Promoted by chance', people[0]!, { files: FILES.map((path) => ({ path, content: text(path, { shared: 0, lines: {} }) })) })
  const branches = [main]
  const edges: Edge[] = []
  const made: Array<{ branch: string; version: number; file: string; name: string }> = []
  const taken: Array<{ branch: string; version: number; of: string }> = []
  const counted = { taken: 0, brought: 0, nothing: 0, decided: 0, back: 0, saved: 0 }
  const said = async (branch: string): Promise<Record<string, Said>> => Object.fromEntries(Object.entries(await p.files(branch)).map(([path, content]) => [path, parse(content) as Said]))

  /** Every line that belongs into this branch, by what happened. */
  const check = async (branch: string, what: string): Promise<void> => {
    const has = new BranchHistory(edges).has({ branch, version: await p.newest(branch) })
    const isThere = (change: { branch: string; version: number }) => (has.get(change.branch) ?? 0) >= change.version
    const away = new Set(taken.filter(isThere).map(({ of }) => of))
    const should = made.filter((change) => isThere(change) && !away.has(change.name)).map(({ file, name }) => `${file} ${name}`).sort()
    const now = await said(branch)
    const is = Object.entries(now).flatMap(([file, { lines }]) => Object.keys(lines).filter((name) => name !== 'begin').map((name) => `${file} ${name}`)).sort()
    if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`seed ${seed}, ${what}: ${JSON.stringify({ tooMuch: is.filter((line) => !should.includes(line)), missing: should.filter((line) => !is.includes(line)), made: made.map(({ branch: at, version, name }) => [name, at, version]), taken, edges })}`)
    // the words in the place that all write are those of a change that is there
    const strange = Object.values(now).map(({ shared }) => made[shared - 1]).filter((change) => change && !isThere(change))
    if (strange.length > 0) throw new Error(`seed ${seed}, ${what}: ${JSON.stringify({ strange, edges })}`)
  }
  const save = async (branch: string): Promise<void> => {
    const now = await said(branch)
    const [file, name] = [one(FILES), `c${made.length + 1}`]
    const next = { shared: chance() < 0.4 ? made.length + 1 : now[file]!.shared, lines: { ...now[file]!.lines, [name]: { by: made.length + 1 } } }
    made.push({ branch, version: await p.save(branch, [{ path: file, content: text(file, next) }], one(people)), file, name })
    counted.saved++
  }
  /**
   * A line that this branch wrote itself, or had when it was made: no other one can be brought back later. Only one branch takes it away: when two did, and one of the two
   * is brought back, a file cannot say that the other one still wants it away, so it comes again, and whoever looks at it first sees that.
   */
  const ownOf = (branch: string): typeof made => {
    const from = edges.find(({ to, made: isMade }) => isMade && to === branch)
    return [...made.filter((change) => change.branch === branch), ...(from ? ownOf(from.from).filter((change) => change.branch !== from.from || change.version <= from.s) : [])]
  }
  const takeAway = async (branch: string): Promise<void> => {
    const now = await said(branch)
    const [own] = ownOf(branch).filter(({ file, name }) => now[file]!.lines[name] !== undefined && !taken.some(({ of }) => of === name)).sort(() => chance() - 0.5)
    if (!own) return
    const { [own.name]: gone, ...lines } = now[own.file]!.lines
    const version = await p.save(branch, [{ path: own.file, content: text(own.file, { shared: now[own.file]!.shared, lines }) }], one(people))
    taken.push({ branch, version, of: own.name })
    counted.taken++
  }
  const make = async (): Promise<void> => {
    const from = one(branches)
    const s = await p.newest(from)
    const id = await p.branch(from, `branch-${branches.length}`, one(people))
    edges.push({ from, s, to: id, t: 1, undone: null, made: true })
    branches.push(id)
  }
  const bring = async (from: string, into: string): Promise<void> => {
    const look = await p.look(from, into)
    if (look.files.total === 0 && look.open === 0) {
      counted.nothing++
      return
    }
    const decisions = decide(look.conflicts, () => one(['mine', 'theirs'] as const))
    // whoever keeps the words of the target everywhere may find that nothing is left to come
    const answer = await p.ask(from, into, one(people), { decisions })
    if (answer.status === 409 && answer.body.error.details.reason === 'nothing_new') {
      counted.nothing++
      return
    }
    expect([answer.status, answer.text.slice(0, 800)]).toEqual([201, expect.any(String)])
    const done = answer.body as StudioPromotion
    edges.push({ from, s: done.source.version, to: into, t: done.target.version!, undone: null, made: false })
    ids.push([done.id, edges.at(-1)!])
    counted.brought++
    counted.decided += done.decided
    await check(into, `${from} into ${into}`)
    const now = await said(into)
    // what the person saw on the side that they chose
    for (const [at, { file, take }] of decisions.entries()) expect([file, now[file]!.shared]).toEqual([file, look.conflicts[at]![take] as number])
  }
  const ids: Array<[string, Edge]> = []
  const back = async (): Promise<void> => {
    const open = ids.filter(([, edge]) => edge.undone === null)
    if (open.length === 0) return
    // on most of the older ones something stands that came in later
    const [id, edge] = one(open.slice(-6))
    const who = one(people)
    let answer = await p.step(edge.to, id, 'undo', who, { target: await p.newest(edge.to) })
    if (answer.body.error?.details?.reason === 'both_changed') answer = await p.step(edge.to, id, 'undo', who, { target: await p.newest(edge.to), decisions: decide(answer.body.error.details.conflicts, () => one(['mine', 'theirs'] as const)) })
    if (answer.status === 409) {
      expect(['later_first', 'nothing_new']).toContain(answer.body.error.details.reason)
      return
    }
    expect([answer.status, answer.text.slice(0, 800)]).toEqual([200, expect.any(String)])
    edge.undone = (answer.body as StudioPromotion).undone!.version
    counted.back++
    await check(edge.to, `${id} brought back`)
  }

  while (counted.brought < TIMES) {
    // somebody may change only so much in a minute
    s.w.clock.now += 10_000
    const what = chance()
    if (what < 0.28) await save(one(branches))
    else if (what < 0.35) await takeAway(one(branches))
    else if (what < 0.4) { if (branches.length < BRANCHES) await make() }
    else if (what < 0.5) await back()
    else {
      const [from, into] = [one(branches), one(branches)]
      if (from !== into) await bring(from, into)
    }
  }
  console.log(counted)
  expect(counted.decided).toBeGreaterThan(TIMES / 20)
  expect(counted.back).toBeGreaterThan(TIMES / 30)
})
