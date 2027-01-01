/** Makes the tests of a package, makes them again after a change, and says which ones are old. */
import { canonical, equal } from '../changes/values.ts'
import { bytesOf, sha256 } from '../release/bytes.ts'
import type { Action } from '../schema/actions.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { Row, Rule, Table } from '../schema/rules.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'
import { casesOfAction } from './action-cases.ts'
import { casesOfRule, decidedNow } from './rule-cases.ts'
import type { Draft, JsonFields } from './types.ts'

/** The tests of one rule or action. */
export interface Made {
  /** `rule:refund-allowed`. */
  entry: string
  title: string
  tests: PackageTest[]
  /** What is not tested and why, and what looks wrong in the rule. Sentences for a person. */
  notes: string[]
}

export interface MakeTestsOptions {
  /** Only these: `rule:refund-allowed`. */
  only?: readonly string[]
  /** The most cases for one rule or action. */
  most?: number
}

/** So many tests of one rule or action are still read by somebody, and leave room for others. */
export const MOST_FOR_ONE = 200

/**
 * The tests of every approved rule and action, without a model. The same package gives the same tests, on every machine and on every day.
 * An entry that nobody approved gives none: nobody said yet that it is right.
 */
export async function makeTests(pkg: AgentPackage, options: MakeTestsOptions = {}): Promise<Made[]> {
  const all = [...Object.values(pkg.rules).map((entry) => ({ kind: 'rule' as const, entry })), ...Object.values(pkg.actions).map((entry) => ({ kind: 'action' as const, entry }))]
  return Promise.all(
    all
      .filter(({ kind, entry }) => options.only?.includes(`${kind}:${entry.id}`) ?? true)
      .map(async ({ kind, entry }) => {
        const made = { entry: `${kind}:${entry.id}`, title: entry.title }
        if (entry.state !== 'approved') return { ...made, tests: [], notes: [entry.state === 'outdated' ? 'Its source has changed, so its owner has to look at it first.' : 'Nobody has approved it yet.'] }
        const limits = { most: Math.min(options.most ?? MOST_FOR_ONE, PACKAGE_LIMITS.tests) }
        const { cases, notes } = kind === 'rule' ? casesOfRule(entry as Rule, limits) : casesOfAction(entry as Action, pkg, limits)
        const digest = await digestOf(kind, entry)
        const tests = await Promise.all(cases.map((draft) => testOf(kind, entry.id, draft, digest)))
        return { ...made, tests, notes }
      }),
  )
}

/** The digest of everything that decides: another title, owner or source makes no other test. */
async function digestOf(kind: 'rule' | 'action', entry: Rule | Action): Promise<string> {
  const { input, output = null, valid } = entry
  const decides =
    'approval' in entry
      ? { input, output, valid, key: entry.key, limit: entry.limit, approval: entry.approval, object: entry.object }
      : { input, output, valid, expressions: entry.expressions ?? null, table: entry.table ? decidesInTable(entry.table) : null }
  return `sha256:${await sha256(bytesOf(`${kind}\n${canonical(decides as unknown as Json)}`))}`
}

/** Of a table all but what is there for people: the notes, and of a variant who approves it and what the basis once said. */
const decidesInTable = ({ variants, rows, ...table }: Table) => {
  const plain = ({ id, when, then }: Row) => ({ id, when, then })
  const of = variants?.of.map(({ id, values, cells, rows: own, without, otherwise }) => ({
    id, values, without: without ?? [], otherwise: otherwise === undefined ? 'basis' : (otherwise?.then ?? null),
    cells: Object.fromEntries(Object.entries(cells ?? {}).map(([row, { when, then }]) => [row, { when: when ?? {}, then: then ?? {} }])),
    rows: (own ?? []).map((row) => ({ ...plain(row), before: row.before ?? null })),
  }))
  return { ...table, rows: rows.map(plain), ...(variants && { variants: { by: variants.by, when_none: variants.when_none ?? 'basis', of } }) }
}

/** The id follows from what goes in, so that the same case has the same file after its rule was changed. */
async function testOf(kind: 'rule' | 'action', id: string, { same, title, ...draft }: Draft, digest: string): Promise<PackageTest> {
  const name = (await sha256(bytesOf(`${kind}\n${id}\n${canonical(same)}`))).slice(0, 10)
  const file = `${id.slice(0, PACKAGE_LIMITS.id - name.length - 1).replace(/-+$/, '')}-${name}`
  const test = { id: file, title, ...(draft.description !== undefined && { description: draft.description }), [kind]: id, made_from: { entry: `${kind}:${id}`, digest, test: '' }, ...draft } as PackageTest
  return signed(test)
}

const digestOfTest = async (test: PackageTest): Promise<string> => `sha256:${await sha256(bytesOf(canonical(test as unknown as Json, 'made_from')))}`

/** A made test after the program itself has written into it: a person has not changed it. */
export const signed = async (test: PackageTest): Promise<PackageTest> => ({ ...test, made_from: { ...test.made_from!, test: await digestOfTest(test) } })

/** Whether a person has changed a made test since: then it is theirs. */
export const isChangedByHand = async (test: PackageTest): Promise<boolean> => test.made_from !== undefined && test.made_from.test !== (await digestOfTest(test))

export interface Remade {
  /** New tests. */
  add: PackageTest[]
  /** The same case, and now something else is expected. A person looks at these before anything else. */
  change: { before: PackageTest; after: PackageTest }[]
  /** Tests that are not made any more. `now`: what the rule expects today for the same input, when that is something else. */
  remove: { test: PackageTest; now: PackageTest['expect'] | null }[]
  /** Tests in which at most the title and the digest of the rule are others. */
  same: PackageTest[]
  /** Tests of a rule or an action that is not approved now. They stay until it is, because then most of them are the same again. */
  waiting: PackageTest[]
  /** Made tests that a person has changed. They stay as they are. `now`: what is made today for the same case, when the rule has changed since. */
  yours: { test: PackageTest; now: PackageTest | null }[]
  made: Made[]
}

/**
 * The made tests of a package once more. Tests by hand are not touched, and neither are those that a person has changed, nor those of rules
 * and actions that `only` leaves out. Nothing is written: a person looks at what changed first.
 */
export async function remakeTests(pkg: AgentPackage, options: MakeTestsOptions = {}): Promise<Remade> {
  const before = new Map<string, PackageTest>()
  const byPerson = new Map<string, PackageTest>()
  for (const test of Object.values(pkg.tests)) {
    if (!test.made_from || (await isChangedByHand(test))) byPerson.set(test.id, test)
    else if (options.only?.includes(test.made_from.entry) ?? true) before.set(test.id, test)
  }
  const made = await makeTests({ ...pkg, tests: Object.fromEntries(byPerson) }, options)
  const result: Remade = { add: [], change: [], remove: [], same: [], waiting: [], yours: [], made }
  const today = new Map(made.flatMap(({ tests }) => tests.map((test) => [test.id, test])))
  for (const [id, test] of today) {
    const old = before.get(id)
    if (byPerson.has(id)) continue
    if (!old) result.add.push(test)
    else if (equal(whatItSays(old), whatItSays(test))) result.same.push(test)
    else result.change.push({ before: old, after: test })
  }
  for (const [id, test] of before) {
    if (today.has(id)) continue
    if (isWaiting(pkg, test)) {
      result.waiting.push(test)
      continue
    }
    const rule = test.rule !== undefined && Object.hasOwn(pkg.rules, test.rule) ? pkg.rules[test.rule]! : null
    const now = rule && test.at !== undefined ? decidedNow(rule, test.input as JsonFields, test.at) : null
    result.remove.push({ test, now: now && !equal(now as unknown as Json, test.expect as unknown as Json) ? now : null })
  }
  for (const [id, test] of byPerson) {
    if (!test.made_from || !(options.only?.includes(test.made_from.entry) ?? true)) continue
    const now = today.get(id)
    result.yours.push({ test, now: now && now.made_from!.digest !== test.made_from.digest ? now : null })
  }
  return result
}

/** The package with its made tests of today. */
export function withRemade(pkg: AgentPackage, { add, change, remove, same }: Remade): AgentPackage {
  const tests = { ...pkg.tests }
  for (const { test } of remove) delete tests[test.id]
  for (const test of [...add, ...same, ...change.map(({ after }) => after)]) tests[test.id] = test
  return { ...pkg, tests }
}

const isWaiting = (pkg: AgentPackage, { rule, action }: PackageTest): boolean => {
  const entry = rule !== undefined ? Object.hasOwn(pkg.rules, rule) && pkg.rules[rule] : action !== undefined && Object.hasOwn(pkg.actions, action) && pkg.actions[action]
  return entry !== false && entry !== undefined && entry.state !== 'approved'
}

const whatItSays = ({ at, input, start, answers, expect }: PackageTest): Json => ({ at: at ?? null, input, start: start ?? null, answers: answers ?? [], expect }) as unknown as Json

export interface OldTests {
  entry: string
  tests: string[]
  /** `changed`: the rule or the action says something else now. `gone`: it is not there any more. `not_approved`: nobody stands for it now. */
  why: 'changed' | 'gone' | 'not_approved'
}

/** The made tests that were made from something that has changed since. They still say what was right then. */
export async function oldTests(pkg: AgentPackage): Promise<OldTests[]> {
  const byEntry = new Map<string, PackageTest[]>()
  for (const test of Object.values(pkg.tests)) if (test.made_from) byEntry.set(test.made_from.entry, [...(byEntry.get(test.made_from.entry) ?? []), test])
  const found = await Promise.all(
    [...byEntry].map(async ([entry, tests]): Promise<OldTests[]> => {
      const [kind, id] = [entry.startsWith('rule:') ? ('rule' as const) : ('action' as const), entry.slice(entry.indexOf(':') + 1)]
      const all: Record<string, Rule | Action> = kind === 'rule' ? pkg.rules : pkg.actions
      const file = Object.hasOwn(all, id) ? all[id]! : null
      if (!file) return [{ entry, tests: tests.map((test) => test.id), why: 'gone' }]
      if (file.state !== 'approved') return [{ entry, tests: tests.map((test) => test.id), why: 'not_approved' }]
      const digest = await digestOf(kind, file)
      const old = tests.filter((test) => test.made_from!.digest !== digest).map((test) => test.id)
      return old.length === 0 ? [] : [{ entry, tests: old, why: 'changed' }]
    }),
  )
  return found.flat()
}
