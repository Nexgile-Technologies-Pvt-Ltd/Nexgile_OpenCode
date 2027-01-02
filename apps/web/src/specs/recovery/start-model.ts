/**
 * WHL-6: what the page of the start knows, what it asks and what it sends (docs/specs/recovery-runs.md, "The start"), without React
 * (`StartForm.tsx`). It asks only what nobody can know: which of several repositories, which documents, what it is for, and what it may cost.
 */
import { RECOVERY_LIMITS, type CreateRecoveryRunBody, type ProjectModelWords, type RecoveryStart, type RecoveryStartRead } from '@nexgile/platform-client'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { steadyStorage } from '../../shell/steady-storage'
import { mayChooseModel } from '../model-words/model-words'
import { nameFault } from '../old-system/model'
import { amountOf } from './model'
import type { WorkModelChoice } from './WorkModel'
import { compareNames } from '../by-name'

/** `product`: the pages of the project. `old`: the rules of a system that is replaced, which has a page of its own (OLD-1). */
export type StartPurpose = 'product' | 'old'

export interface StartAnswers {
  purpose: StartPurpose
  /** Repositories that the run does not read. */
  withoutCode: readonly string[]
  /** Documents that it does not read, as `file:<id>` or `source:<id>`. */
  withoutText: readonly string[]
  budget: string
  /** What people call the old system. */
  name: string
  withTests: boolean
  withCovered: boolean
  withUnused: boolean
  model: WorkModelChoice
}

export const leaveKey = ({ kind, id }: NonNullable<RecoveryStartRead['leave']>): string => `${kind}:${id}`

/** What stands in the form before anybody touched it: the code of an old system is no part of the product, and where there is no other code the start is for that system. */
export function firstAnswers({ repositories }: Pick<RecoveryStart, 'repositories'>, projectName: string): StartAnswers {
  const old = repositories.filter((r) => r.oldSystem !== null)
  const isAllOld = old.length > 0 && old.length === repositories.length
  return {
    purpose: isAllOld ? 'old' : 'product',
    withoutCode: isAllOld ? [] : old.map((r) => r.id),
    withoutText: [],
    budget: '',
    name: old.length === 0 ? projectName : '',
    withTests: false,
    withCovered: false,
    withUnused: false,
    model: { word: 'recommended', mayBeWeaker: false },
  }
}

/** `choose`: the person ticks what counts. `known`: there is one thing, and it is said. `none`: there is nothing. */
export type StartPart = 'choose' | 'known' | 'none'
export interface StartAsks {
  purpose: boolean
  code: StartPart
  text: StartPart
  budget: boolean
  model: boolean
}

export function asksOf({ repositories, read }: Pick<RecoveryStart, 'repositories' | 'read'>, may: { maySetBudget: boolean }, words: ProjectModelWords | null): StartAsks {
  return {
    // without code there is no old system to read
    purpose: repositories.length > 0,
    code: repositories.length > 1 ? 'choose' : repositories.length === 1 ? 'known' : 'none',
    text: read.some((r) => r.leave !== null) ? 'choose' : read.length > 0 ? 'known' : 'none',
    budget: may.maySetBudget,
    model: mayChooseModel(words),
  }
}

export type StartMissing = 'source' | 'agent' | 'machines'
/** What has to be there before an agent can begin, the first thing first. */
export function missingFor({ repositories, hasSource, agent, hasMachines }: Pick<RecoveryStart, 'repositories' | 'hasSource' | 'agent' | 'hasMachines'>): StartMissing[] {
  return [...(hasSource ? [] : ['source' as const]), ...(agent === null ? [] : ['agent' as const]), ...(repositories.length > 0 && !hasMachines ? ['machines' as const] : [])]
}

/** The old systems of the project that have a page already, each once. */
export const oldSystemsOf = ({ repositories }: Pick<RecoveryStart, 'repositories'>): Array<{ id: string; name: string }> =>
  [...new Map(repositories.flatMap((r) => (r.oldSystem ? [[r.oldSystem.id, r.oldSystem] as const] : []))).values()].toSorted((a, b) => compareNames(a.name, b.name))

/** The repositories that count for what the person chose: one belongs to one old system at most. */
export const codeFor = ({ repositories }: Pick<RecoveryStart, 'repositories'>, purpose: StartPurpose): RecoveryStart['repositories'] => (purpose === 'old' ? repositories.filter((r) => r.oldSystem === null) : repositories)

/** The repositories that are read. */
export const chosenCode = (start: Pick<RecoveryStart, 'repositories'>, { purpose, withoutCode }: Pick<StartAnswers, 'purpose' | 'withoutCode'>): RecoveryStart['repositories'] =>
  codeFor(start, purpose).filter((r) => !withoutCode.includes(r.id))

/** Whether there is a document whose words count after what the person left out. What cannot be left out stays. */
const hasText = ({ read }: Pick<RecoveryStart, 'read'>, { withoutText }: Pick<StartAnswers, 'withoutText'>): boolean =>
  read.some((r) => r.read > 0 && (r.leave === null || !withoutText.includes(leaveKey(r.leave))))

/** `codeGone`: nothing of the code that is chosen can be read any more. */
export type StartFault = 'code' | 'codeGone' | 'text' | 'tooMany' | 'budget' | 'name' | 'nameLong'

/** What keeps the form from being sent, in its order; none: it can go. `isAmount`: whether a budget that is typed can be one. */
export function faultsOf(start: Pick<RecoveryStart, 'repositories' | 'read'>, answers: StartAnswers, isAmount: (typed: string) => boolean): StartFault[] {
  const { purpose, name, budget, withoutText } = answers
  const named = nameFault(name)
  const chosen = chosenCode(start, answers)
  const code: StartFault[] = start.repositories.length === 0 ? [] : chosen.length === 0 ? ['code'] : chosen.every((r) => r.isGone) ? ['codeGone'] : []
  if (purpose === 'old') return [...(named === null ? [] : [named === 'missing' ? ('name' as const) : ('nameLong' as const)]), ...code]
  const files = withoutText.filter((key) => key.startsWith('file:')).length
  return [
    ...code,
    ...(start.repositories.length === 0 && !hasText(start, answers) ? ['text' as const] : files > RECOVERY_LIMITS.leftOutFiles || withoutText.length - files > RECOVERY_LIMITS.leftOutSources ? ['tooMany' as const] : []),
    ...(budget.trim() !== '' && !isAmount(budget) ? ['budget' as const] : []),
  ]
}

/** What is sent for the product; only what differs from what would happen without it. */
export function runBody(start: Pick<RecoveryStart, 'repositories'>, answers: StartAnswers, { words, unusedOn }: { words: ProjectModelWords | null; unusedOn: boolean }): CreateRecoveryRunBody {
  const { withoutText, budget, withTests, withCovered, withUnused, model } = answers
  const code = chosenCode(start, answers)
  const of = (kind: 'file' | 'source') => withoutText.flatMap((key) => (key.startsWith(`${kind}:`) ? [key.slice(kind.length + 1)] : []))
  return {
    ...(start.repositories.length > 0 ? { withTests, withCovered, ...(unusedOn ? { withUnused } : {}) } : {}),
    ...(code.length < start.repositories.length ? { repositoryIds: code.map((r) => r.id) } : {}),
    ...(withoutText.length > 0 ? { leaveOut: { files: of('file'), sources: of('source') } } : {}),
    ...(budget.trim() === '' ? {} : { budgetUsd: amountOf(budget)! }),
    ...(mayChooseModel(words) ? { model: model.word, mayBeWeaker: model.mayBeWeaker } : {}),
  }
}

/** Answers that name what is gone by now say nothing of what is there. */
export function stillThere(answers: StartAnswers, { repositories, read }: Pick<RecoveryStart, 'repositories' | 'read'>): StartAnswers {
  const code = new Set(repositories.map((r) => r.id))
  const text = new Set(read.flatMap((r) => (r.leave ? [leaveKey(r.leave)] : [])))
  const [withoutCode, withoutText] = [answers.withoutCode.filter((id) => code.has(id)), answers.withoutText.filter((key) => text.has(key))]
  const purpose = repositories.length === 0 ? 'product' : answers.purpose
  const isSame = withoutCode.length === answers.withoutCode.length && withoutText.length === answers.withoutText.length && purpose === answers.purpose
  return isSame ? answers : { ...answers, purpose, withoutCode, withoutText }
}

// ---- what somebody chose and did not send: a reload and a sign-in that ends by itself leave it as it was ----

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export interface StartOf {
  userId: string
  projectId: string
}
const entryOf = ({ userId, projectId }: StartOf): string => `${KEPT_TYPING_PREFIX}${userId}.whole.${projectId}`

export function keepAnswers(of: StartOf, answers: StartAnswers | null, store: Store | null = steadyStorage('session')): void {
  try {
    if (answers) store?.setItem(entryOf(of), JSON.stringify(answers))
    else store?.removeItem(entryOf(of))
  } catch {
    // no room, or not allowed: the page begins again after a reload, as it did
  }
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

/** `first`: what stands there without them. */
export function keptAnswers(of: StartOf, first: StartAnswers, store: Store | null = steadyStorage('session')): StartAnswers {
  try {
    const kept = JSON.parse(store?.getItem(entryOf(of)) ?? 'null') as Partial<Record<keyof StartAnswers, unknown>> | null
    if (typeof kept !== 'object' || kept === null) return first
    const { word, mayBeWeaker } = (kept.model ?? {}) as Partial<Record<keyof WorkModelChoice, unknown>>
    return {
      purpose: kept.purpose === 'old' || kept.purpose === 'product' ? kept.purpose : first.purpose,
      withoutCode: strings(kept.withoutCode),
      withoutText: strings(kept.withoutText),
      budget: typeof kept.budget === 'string' ? kept.budget : '',
      name: typeof kept.name === 'string' ? kept.name : first.name,
      withTests: kept.withTests === true,
      withCovered: kept.withCovered === true,
      withUnused: kept.withUnused === true,
      model: { word: word === 'quick' || word === 'strong' ? word : 'recommended', mayBeWeaker: mayBeWeaker === true },
    }
  } catch {
    return first
  }
}

/** What somebody had chosen when a run took the place of the form, which did not start from it: whether it was anything, and what they wanted to spend at most. */
export function chosenInForm(of: StartOf, start: Pick<RecoveryStart, 'repositories'>, projectName: string, store: Store | null = steadyStorage('session')): { isAny: boolean; budgetUsd: number | null } {
  const first = firstAnswers(start, projectName)
  const kept = keptAnswers(of, first, store)
  const isAny = (Object.keys(first) as (keyof StartAnswers)[]).some((name) => JSON.stringify(kept[name]) !== JSON.stringify(first[name]))
  return { isAny, budgetUsd: kept.purpose === 'old' ? null : amountOf(kept.budget) }
}
