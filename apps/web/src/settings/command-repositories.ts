/**
 * DOR-9: commands in the comments of pull requests, for the lists of Settings › Git: which repositories take them, what one command may cost and for whom the
 * commands of people work who have no account here (docs/cloud/pull-request-commands.md). One answer has all of them, because each list loads its repositories
 * page by page. A press of the switch saves at once and changes nothing else; the dialog sends only what the person changed there.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CommentCommandRepository, CommentCommandRepositoryBody } from '@nexgile/platform-client'
import { amountFault, amountOf, amountText } from '../budgets/model'
import { formatDollars } from '../format'
import { codeOf, detailNumber, reasonOf } from '../shell/errors'
import { platform } from '../shell/platform'
import type { FieldProblems } from './components/use-checked-form'
import type { FieldProblem } from './pages/secret-rules'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export type CommandSetting = Pick<CommentCommandRepository, 'isOn' | 'budgetUsd' | 'actsFor' | 'version'>
export type CommandPerson = NonNullable<CommandSetting['actsFor']>

/** What is the same for all repositories. */
export interface CommandBounds {
  /** What a command may cost where nobody set anything. */
  usualBudgetUsd: number
  maxBudgetUsd: number
  /** Whom this person may name. */
  people: readonly CommandPerson[]
}

export interface CommandRepositories {
  /** Null while it is read, or when that failed. */
  settings: ReadonlyMap<string, CommandSetting> | null
  bounds: CommandBounds
  /** Repositories whose switch is being saved. */
  busy: ReadonlySet<string>
  /** Why the settings cannot be read, or the last press was refused. */
  problem: SettingsProblem | null
  retry(): void
  turn(repositoryId: string, isOn: boolean): Promise<void>
  /** What stands there now, read again; null when the repository is gone. */
  readNow(repositoryId: string): Promise<CommandSetting | null>
  /** Saved elsewhere, in the dialog. */
  put(repositoryId: string, setting: CommandSetting): void
}

/** Commands count until somebody switches them off for the repository. */
const USUAL: CommandSetting = { isOn: true, budgetUsd: null, actsFor: null, version: 0 }
/** A repository that the answer does not name is new: nobody set anything there yet. */
export const commandsOf = (settings: ReadonlyMap<string, CommandSetting>, repositoryId: string): CommandSetting => settings.get(repositoryId) ?? USUAL

const NO_BOUNDS: CommandBounds = { usualBudgetUsd: 0, maxBudgetUsd: 0, people: [] }

const REFUSED_KEYS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'web.settings.git.commands.form.changed',
  person_not_possible: 'web.settings.git.commands.form.personGone',
}

export type CommandField = 'budget' | 'actsFor'
export interface CommandForm extends Record<CommandField, string> {}
export type CommandProblem = SettingsProblem & { reason?: string; fieldProblems?: FieldProblems<CommandField> }

const budgetRange = (max: number, locale?: string): FieldProblem => ({ key: 'web.settings.git.commands.form.budgetRange', values: { min: formatDollars(0.01, { locale }), max: formatDollars(max, { locale, short: true }) } })

/** The words for a refused change. */
export function commandProblem(error: unknown): CommandProblem {
  const reason = codeOf(error) === 'conflict' ? reasonOf(error) : undefined
  if (reason === 'person_not_possible') return { key: 'web.settings.invalid', reason, fieldProblems: { actsFor: { key: REFUSED_KEYS.person_not_possible! } } }
  if (reason && Object.hasOwn(REFUSED_KEYS, reason)) return { key: REFUSED_KEYS[reason]!, reason }
  // the largest budget was lowered since the page was opened
  if (codeOf(error) === 'budget_invalid') return { key: 'web.settings.invalid', reason: 'budget_invalid', fieldProblems: { budget: budgetRange(detailNumber(error, 'max') ?? 0) } }
  const problem = settingsProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return problem
}

// ── the form ────────────────────────────────────────────────────────────────

/** '' stands for what every thread from outside gets, and for nobody. */
export const commandForm = (s: CommandSetting): CommandForm => ({ budget: amountText(s.budgetUsd), actsFor: s.actsFor?.userId ?? '' })

export function commandFormProblems(form: CommandForm, maxUsd: number, locale: string): FieldProblems<CommandField> {
  if (form.budget.trim() === '') return {}
  const usd = amountOf(form.budget)
  if (usd === null) return { budget: amountFault(form.budget, 'web.settings.git.commands.form.budgetWrong') }
  if (usd < 0.01 || usd > maxUsd) return { budget: budgetRange(maxUsd, locale) }
  return {}
}

/** Only what differs from what the form began with: whoever changes the budget does not name the person again, whom another administrator may have named. */
export function commandBody(form: CommandForm, before: CommandSetting): CommentCommandRepositoryBody {
  const was = commandForm(before)
  const usd = form.budget.trim() === '' ? null : amountOf(form.budget)
  return { ...(usd === before.budgetUsd ? {} : { budgetUsd: usd }), ...(form.actsFor === was.actsFor ? {} : { actsFor: form.actsFor || null }), version: before.version }
}

/** After somebody else saved: what they saved, with what this person changed on top. */
export function rebasedCommandForm(form: CommandForm, before: CommandSetting, now: CommandSetting): CommandForm {
  const [was, is] = [commandForm(before), commandForm(now)]
  return { budget: form.budget === was.budget ? is.budget : form.budget, actsFor: form.actsFor === was.actsFor ? is.actsFor : form.actsFor }
}

// ── what the page holds ─────────────────────────────────────────────────────

export function useCommandRepositories(orgId: string, isOffered: boolean): CommandRepositories {
  const [settings, setSettings] = useState<ReadonlyMap<string, CommandSetting> | null>(null)
  const [bounds, setBounds] = useState(NO_BOUNDS)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)
  const running = useRef(new Set<string>())
  const latest = useRef(settings)
  latest.current = settings

  const read = useCallback(async () => {
    const answer = await platform.call('commentCommands.repositories.list', { params: { orgId } })
    return { all: new Map<string, CommandSetting>(answer.repositories.map((r) => [r.repositoryId, r])), bounds: { usualBudgetUsd: answer.usualBudgetUsd, maxBudgetUsd: answer.maxBudgetUsd, people: answer.people } }
  }, [orgId])

  useEffect(() => {
    if (!isOffered) return
    let live = true
    setProblem(null)
    read().then(
      (answer) => {
        if (!live) return
        setSettings(answer.all)
        setBounds(answer.bounds)
      },
      (error: unknown) => {
        if (live) setProblem(commandProblem(error))
      },
    )
    return () => {
      live = false
    }
  }, [read, isOffered, round])

  const put = useCallback((repositoryId: string, setting: CommandSetting) => setSettings((all) => new Map(all ?? []).set(repositoryId, setting)), [])

  const turn = useCallback(
    async (repositoryId: string, isOn: boolean) => {
      if (running.current.has(repositoryId)) return
      running.current.add(repositoryId)
      setBusy(new Set(running.current))
      setProblem(null)
      const before = commandsOf(latest.current ?? new Map(), repositoryId)
      put(repositoryId, { ...before, isOn })
      try {
        // no version: the press says only on or off, and leaves alone what somebody else set beside it
        put(repositoryId, await platform.call('commentCommands.repositories.update', { params: { orgId, repositoryId }, body: { isOn } }))
      } catch (error) {
        put(repositoryId, before)
        setProblem(commandProblem(error))
      } finally {
        running.current.delete(repositoryId)
        setBusy(new Set(running.current))
      }
    },
    [orgId, put],
  )

  const readNow = useCallback(
    async (repositoryId: string) => {
      const answer = await read()
      setSettings(answer.all)
      setBounds(answer.bounds)
      return answer.all.get(repositoryId) ?? null
    },
    [read],
  )
  return { settings, bounds, busy, problem, retry: useCallback(() => setRound((n) => n + 1), []), turn, readNow, put }
}
