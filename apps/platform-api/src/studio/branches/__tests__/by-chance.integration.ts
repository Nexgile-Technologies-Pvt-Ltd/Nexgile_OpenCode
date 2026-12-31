/**
 * BLD-8: 500 changes made by chance by five people on six branches of one project, several at the same moment. After each round every branch has to have what
 * its own people did and nothing of the others: files, entries of the map, sets of tests, locks, titles of sets, names. The model is a plain list of what was
 * answered with yes. `SEED=<n>` repeats a run.
 *
 * Run by `bun run test:platform studio/branches/__tests__/by-chance` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioBranch, StudioBranches, StudioLocks, StudioMapList, StudioPackage, StudioProject, StudioTests, StudioTestSet, type StudioFileInput } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'

setDefaultTimeout(300_000)
const CHANGES = 500
const AT_ONCE = 5
const seed = Number(process.env.SEED ?? Date.now() % 1_000_000)

let s: AccessWorld
let people: Person[]
beforeAll(async () => {
  s = await accessWorld('by-chance')
  const { owner, admin, editor } = s.c.members.A
  people = [owner, admin, editor, await s.member('mia', 'editor'), await s.member('ben', 'admin')]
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
const one = <T>(of: readonly T[]): T => of[Math.floor(chance() * of.length)]!

interface Model {
  id: string
  name: string
  files: Map<string, string>
  /** The entries of the map, of which this branch has other words than the others. */
  sets: Map<string, string>
  locks: Set<string>
}

test(`${CHANGES} changes by five people on six branches: none turns up on another one (seed ${seed})`, async () => {
  const project = await s.project('By chance', people[0], { files: REFUND })
  const good = (answer: Answer): any => {
    if (answer.status >= 300) throw new Error(`${answer.status} ${answer.text.slice(0, 400)}`)
    return answer.body
  }
  const model: Model[] = [{ id: project, name: 'main', files: new Map(REFUND.map(({ path, content }) => [path, content])), sets: new Map(), locks: new Set() }]
  const make = async (name: string, from: Model): Promise<void> => {
    const made = StudioBranch.parse(good(await s.call(one(people), 'POST', `/projects/${from.id}/branches`, { name })))
    const { sets } = StudioTests.parse(await s.ok(people[0]!, 'GET', `/projects/${made.id}/tests`))
    model.push({ id: made.id, name, files: new Map(from.files), sets: new Map(sets.map((set) => [set.id, set.title])), locks: new Set() })
    expect(sets.map(({ title }) => title).sort()).toEqual([...from.sets.values()].sort())
  }
  for (const name of ['next', 'fix/limits', 'größer', 'try-1', 'try-2']) await make(name, one(model))

  /** The same file on every branch, with words that say where they belong. */
  const paths = ['scripts/a.py', 'scripts/b.js', 'scripts/c.py', 'agents/clerk.yaml', 'workflows/d.yaml', 'ontology/rules/refund-allowed.yaml']
  const contentFor = (path: string, at: Model, n: number): string =>
    path.startsWith('ontology/') ? REFUND.find((file) => file.path === path)!.content.replace(/^title: .*$/m, `title: Change ${n} on ${model.indexOf(at)}`) : path.endsWith('.yaml') ? `id: made-by-chance\ntitle: ${JSON.stringify(`Change ${n} of ${at.name}`)}\n` : `# ${path}: change ${n} of ${at.name}\n`
  const done: Record<string, number> = {}
  let refused = 0

  /** One change. What it does to the model happens only when the server said yes. */
  async function change(n: number, at: Model): Promise<void> {
    const who = one(people)
    const kind = one(['save', 'save', 'save', 'save', 'delete', 'set', 'set', 'lock', 'unlock', 'rename', 'restore'] as const)
    const call = (method: string, rest: string, body?: unknown): Promise<Answer> => s.call(who, method, `/projects/${at.id}${rest}`, body)
    const said = (answer: Answer): boolean => {
      // the same file at the same moment, or something that somebody locked, is a no with a reason. Nothing else may go wrong
      if (![200, 201, 204, 409, 404].includes(answer.status)) throw new Error(`${kind}: ${answer.status} ${answer.text.slice(0, 400)}`)
      const isYes = answer.status < 300
      if (isYes) done[kind] = (done[kind] ?? 0) + 1
      else refused++
      return isYes
    }
    const { version } = StudioProject.parse(good(await call('GET', '')))
    const isLocked = (path: string): boolean => at.locks.has(path)
    if (kind === 'save') {
      const files: StudioFileInput[] = [...new Set([one(paths), one(paths)])].map((path) => ({ path, content: contentFor(path, at, n) }))
      if (said(await call('POST', '/versions', { base: version, files, deleted: [] }))) for (const { path, content } of files) at.files.set(path, content)
    } else if (kind === 'delete') {
      const path = one(paths.slice(0, 5))
      if (at.files.has(path) && said(await call('POST', '/versions', { base: version, files: [], deleted: [path] }))) at.files.delete(path)
    } else if (kind === 'restore') {
      const before = Math.max(1, version - 1)
      const { files } = StudioPackage.parse(good(await call('GET', `/versions/${before}/package`)))
      if (said(await call('POST', `/versions/${before}/restore`, { base: version, message: '' }))) at.files = new Map(files.map(({ path, content }) => [path, content]))
    } else if (kind === 'set') {
      const [id] = at.sets.keys()
      if (id !== undefined && chance() < 0.4) {
        if (said(await s.call(people[0]!, 'DELETE', `/projects/${at.id}/tests/sets/${id}`))) at.sets.delete(id)
        return
      }
      const title = `Set ${n} of ${at.name}`
      if (at.sets.size >= 20) return
      const answer = await call('POST', '/tests/sets', { title, ownerId: people[0]!.userId, tests: { kind: 'rule', id: 'refund-allowed' } })
      if (said(answer)) at.sets.set(StudioTestSet.parse(answer.body).id, title)
    } else if (kind === 'lock') {
      const path = one(paths.slice(0, 5))
      if (isLocked(path) || !at.files.has(path)) return
      if (said(await s.call(people[0]!, 'POST', `/projects/${at.id}/locks`, { reason: `Change ${n} of ${at.name}`, path }))) at.locks.add(path)
    } else if (kind === 'unlock') {
      const { open } = StudioLocks.parse(good(await call('GET', '/locks')))
      if (open.length > 0 && said(await s.call(people[0]!, 'POST', `/projects/${at.id}/locks/${open[0]!.id}/unlock`))) at.locks.delete(open[0]!.path)
    } else if (at.id !== project) {
      const name = `renamed-${n}`
      if (said(await s.call(who, 'PATCH', `/projects/${project}/branches/${at.id}`, { name, was: at.name }))) at.name = name
    }
  }

  /** Everything that each branch has, beside what the model says. */
  async function compare(n: number): Promise<void> {
    await Promise.all(model.map(async (at) => {
      const read = (rest: string) => s.ok(people[1]!, 'GET', `/projects/${at.id}${rest}`)
      const { version, branch } = StudioProject.parse(await read(''))
      const { files } = StudioPackage.parse(await read(`/versions/${version}/package`))
      expect([n, at.name, Object.fromEntries(files.map(({ path, content }) => [path, content]))]).toEqual([n, at.name, Object.fromEntries([...at.files].sort(([a], [b]) => (a < b ? -1 : 1)))])
      expect([n, branch?.name, branch?.count]).toEqual([n, at.name, model.length])
      const { sets } = StudioTests.parse(await read('/tests'))
      expect([n, at.name, sets.map(({ id, title }) => [id, title]).sort()]).toEqual([n, at.name, [...at.sets].sort()])
      expect([n, at.name, StudioLocks.parse(await read('/locks')).open.map(({ path }) => path).sort()]).toEqual([n, at.name, [...at.locks].sort()])
      const { entries } = StudioMapList.parse(await read('/map?state=all'))
      const title = /^title: (.*)$/m.exec(at.files.get('ontology/rules/refund-allowed.yaml')!)![1]!
      expect([n, at.name, entries.find(({ id }) => id === 'refund-allowed')?.title]).toEqual([n, at.name, title.replace(/^["']|["']$/g, '')])
    }))
    const { branches } = StudioBranches.parse(await s.ok(people[1]!, 'GET', `/projects/${project}/branches`))
    expect(branches.map(({ id, name }) => [id, name]).sort()).toEqual(model.map(({ id, name }) => [id, name]).sort())
  }

  await compare(0)
  let n = 0
  let last = performance.now()
  while (Object.values(done).reduce((a, b) => a + b, 0) < CHANGES) {
    // somebody may change only so much in a minute
    if (n % 50 === 0) s.w.clock.now += 61_000
    // different branches at the same moment, and one change of a branch at a time: the model knows no order of two on one
    const at = [...model].sort(() => chance() - 0.5).slice(0, AT_ONCE)
    const changes = at.map((where) => change(++n, where))
    await Promise.all(changes)
    if (n % 50 === 0) {
      await compare(n)
      if (performance.now() - last > 240_000) throw new Error('too slow')
      last = performance.now()
    }
    if (n > CHANGES * 4) throw new Error(`only ${JSON.stringify(done)} of ${n} went through, ${refused} were refused`)
  }
  await compare(n)
  expect(Object.keys(done).length).toBeGreaterThanOrEqual(7)
  console.log(`[branches] ${JSON.stringify(done)}, ${refused} refused, seed ${seed}`)
})
