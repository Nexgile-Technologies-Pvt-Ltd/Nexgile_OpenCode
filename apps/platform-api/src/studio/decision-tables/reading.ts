/**
 * What the library of tables reads and writes in the files of packages (FLW-4). Pure: it runs on a thread, or for a whole package in a process
 * (`../reading`), because a table can have 1,000 rows, and a package 20 MB.
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import { usesOfThing } from '@nexgile/agent-spec/edit'
import { bytesOfDraft, bytesOfWords, readPackage, valueOfFile, wordsOf, type PackageFiles } from '@nexgile/agent-spec/files'
import { forLibrary, forProject, isSameTable } from '@nexgile/agent-spec/library'
import { ruleRunner } from '@nexgile/agent-spec/make-tests'
import { joinPackages } from '@nexgile/agent-spec/merge'
import { givesOf, partOfPath, RuleSchema, type Fits, type PackageTest, type Rule } from '@nexgile/agent-spec/schema'
import { secretsInWords } from '@nexgile/agent-spec/secrets'
import { checkRule } from '@nexgile/agent-spec/tables'
import type { StudioDecisionTableEffect } from '@nexgile/platform-client'
import { findingOf } from '../programs/receive.ts'
import type { Texts } from '../reading/tasks.ts'

export const pathOf = (name: string): string => `ontology/rules/${name}.yaml`

export function readRule(name: string, content: string): Rule | null {
  try {
    const { success, data } = RuleSchema.safeParse(valueOfFile(pathOf(name), bytesOfWords(content)))
    return success ? data : null
  } catch {
    return null
  }
}
/** The file as `rule` says it. With `before`, the file as it was: its comments and its order stay. */
const writeRule = (rule: Rule, before?: string): string => wordsOf(bytesOfDraft(pathOf(rule.id), rule, before === undefined ? undefined : bytesOfWords(before)))

// ── into the library ─────────────────────────────────────────────────────────

export interface ShelveTableTask {
  /** The file of the project. */
  content: string
  name: string
  version: number
  /** The newest version of the library, as JSON. */
  newest: string | null
}
/** What a list says about a version. */
export interface TableWords {
  title: string
  about: string
  fits: Fits
  rows: number
  inputs: number
  outputs: number
}
export type ShelvedTable =
  /** `rule`: as JSON. `copy`: the file of the project, which is now this version. `isNew`: it says something else than the newest one. `from`: the version that the copy was. */
  | { ok: true; rule: string; copy: string; words: TableWords; ownerRole: string | null; isNew: boolean; from: number | null }
  /** `secret`: a password or a key stands there. */
  | { ok: false; why: 'broken' | 'no_table' | 'mistake' | 'secret'; message: string; path: string }

function* textsIn(value: unknown, path: string): Generator<[path: string, text: string]> {
  if (typeof value === 'string') yield [path, value]
  else if (Array.isArray(value)) for (const [index, one] of value.entries()) yield* textsIn(one, `${path}.${index}`)
  else if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) yield* textsIn(one, path === '' ? key : `${path}.${key}`)
}

export function shelveTable({ content, name, version, newest }: ShelveTableTask): ShelvedTable {
  const rule = readRule(name, content)
  if (!rule) return { ok: false, why: 'broken', message: 'Nobody can read what is written in the file of this rule. Repair it first.', path: '' }
  if (!rule.table) return { ok: false, why: 'no_table', message: 'Only a rule that a decision table decides can be in the library.', path: '' }
  const [mistake] = checkRule(rule).errors
  if (mistake) return { ok: false, why: 'mistake', message: mistake.message, path: mistake.path.join('.') }
  const kept = forLibrary(rule, name, version)
  for (const [path, text] of textsIn(kept, '')) {
    if (secretsInWords(text).length > 0) return { ok: false, why: 'secret', message: 'A password or a key stands in this table. Every project would get it.', path }
  }
  const old = newest === null ? null : (JSON.parse(newest) as Rule)
  const gives = givesOf({ output: rule.output, table: rule.table })
  return {
    ok: true, rule: JSON.stringify(kept), copy: writeRule({ ...rule, version }, content), ownerRole: /^role:(.+)$/.exec(rule.owner)?.[1] ?? null, isNew: !old || !isSameTable(rule, old), from: rule.version ?? null,
    words: {
      title: rule.title, about: rule.description ?? '', fits: rule.table.fits ?? 'one', rows: rule.table.rows.length, inputs: Object.keys(rule.input.properties).length,
      outputs: 'problem' in gives ? 0 : Object.keys(rule.output.properties).length,
    },
  }
}

// ── into a project ───────────────────────────────────────────────────────────

/** `newest`: the version to take, as JSON. `here`: the file of the project. `old`: the version that this copy says it is, as JSON, when the library has it. */
export interface TakeTableTask {
  name: string
  newest: string
  here: string | null
  old: string | null
}
/**
 * `own`: what the project has of its own. `changed`: it has changed its copy, and `before` is the file that both changes are put together over.
 * `other`: it has another rule with this name.
 */
export type TakenTable = { ok: true; content: string; own: 'no' | 'changed' | 'other'; before: string | null; approveAgain: boolean } | { ok: false; why: 'broken' }

export function takeTable({ name, newest, here, old }: TakeTableTask): TakenTable {
  const theirs = JSON.parse(newest) as Rule
  if (here === null) return { ok: true, content: writeRule(forProject(theirs, null, null)), own: 'no', before: null, approveAgain: true }
  const mine = readRule(name, here)
  if (!mine) return { ok: false, why: 'broken' }
  const from = old === null || mine.version === undefined ? null : (JSON.parse(old) as Rule)
  const next = forProject(theirs, mine, from)
  const answer = { ok: true, content: writeRule(next, here), approveAgain: next.state !== mine.state } as const
  if (isSameTable(mine, theirs) || (from && isSameTable(mine, from))) return { ...answer, own: 'no', before: null }
  if (!from) return { ...answer, own: 'other', before: null }
  // who answers for it, and what somebody has approved, is of the project alone: it is no change of the table on either side
  const { approved: _, ...said } = from
  const before: Rule = { ...said, state: mine.state, owner: mine.owner, source: mine.source, valid: mine.valid, ...(mine.approved && { approved: mine.approved }) }
  return { ...answer, own: 'changed', before: writeRule(before, here), approveAgain: true }
}

// ── what would change there ──────────────────────────────────────────────────

export interface TableEffectTask extends TakeTableTask {
  /** The whole package of the project. */
  files: Texts
  /** So many steps, tests and findings are named. */
  named: number
}
export type FoundEffect = ({ ok: true } & Omit<StudioDecisionTableEffect, 'version' | 'projectVersion'>) | { ok: false; why: 'broken' }

const titleIn = (files: PackageFiles, path: string): string => {
  const value = valueOfFile(path, files.get(path)!)
  return value && typeof value === 'object' && 'title' in value && typeof value.title === 'string' ? value.title : path
}
/** What the same finding says, wherever its line stands now. */
const keyOf = ({ code, file, path, message }: Finding): string => JSON.stringify([code, file, path, message])

export function tableEffect({ files, named, ...task }: TableEffectTask): FoundEffect {
  const taken = takeTable(task)
  if (!taken.ok) return taken
  const path = pathOf(task.name)
  const joined = taken.before === null ? null : joinPackages(new Map([[path, taken.before]]), new Map([[path, task.here!]]), new Map([[path, taken.content]]))
  const content = joined?.kind === 'joined' ? joined.files.get(path)! : taken.content
  const now: PackageFiles = new Map(files.map(([at, text]) => [at, bytesOfWords(text)]))
  const then: PackageFiles = new Map([...now, [path, bytesOfWords(content)]])

  const uses = task.here === null ? [] : usesOfThing(now, 'rules', task.name).filter(({ file }) => partOfPath(file)?.part !== 'tests')
  const places = new Map(uses.map(({ file, step }) => [`${file} ${step?.id ?? ''}`, { file, title: titleIn(now, file), step: step?.title ?? null }]))
  const known = new Set(checkPackage(now, { cedar, apps: ALL_FACTS, most: Infinity }).findings.map(keyOf))
  const found = checkPackage(then, { cedar, apps: ALL_FACTS, most: Infinity }).findings.filter((one) => !known.has(keyOf(one)))
  return {
    ok: true,
    before: task.here === null ? null : { ...readRule(task.name, task.here)! },
    after: { ...readRule(task.name, content)! },
    own: taken.own === 'changed' ? (joined!.kind === 'joined' ? 'joined' : 'conflict') : taken.own,
    approveAgain: taken.approveAgain,
    uses: [...places.values()].slice(0, named),
    tests: testsThen(now, then, task.name, named),
    findings: found.slice(0, named).map(findingOf),
    more: Math.max(0, found.length - named),
  }
}

/** The tests of this rule that pass now and do not pass with the other table. They ask nobody, so they run here at once. */
function testsThen(now: PackageFiles, then: PackageFiles, name: string, named: number): StudioDecisionTableEffect['tests'] {
  const [before, after] = [now, then].map((files) => {
    const read = readPackage(files)
    return read.ok ? read.package.model : null
  })
  if (!before || !after) return { count: 0, fail: [], failed: 0 }
  const tests = Object.values(before.tests).filter((test) => test.rule === name)
  const passes = (model: typeof before) => {
    const run = Object.hasOwn(model.rules, name) ? ruleRunner(model) : null
    return (test: PackageTest) => run?.(test).result === 'passed'
  }
  const [passedBefore, passesAfter] = [passes(before), passes(after)]
  const fail = tests.filter((test) => passedBefore(test) && !passesAfter(test)).map(({ id, title }) => ({ id, title: title ?? id }))
  return { count: tests.length, fail: fail.slice(0, named), failed: fail.length }
}
