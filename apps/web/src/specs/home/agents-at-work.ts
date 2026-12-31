/**
 * The words and the ways of "Agents at work" (SHL-4), without React. What is in the list, in which order and who may see it says the
 * server (`specs-agents-at-work.ts` of `packages/platform-client`).
 *
 * A line says what is worked on, and at its end how far it is and since when. Its words lead to the run; a pull request has a link of
 * its own, because it is a page of another service.
 */
import {
  AGENT_WORK_KINDS,
  isAgentWorkOver,
  type AgentsAtWork,
  type AgentWork,
  type AgentWorkDocument,
  type AgentWorkKind,
} from '@nexgile/platform-client'
import { workspacePath } from '../../cloud/agents/agents-model'
import { relativeTime } from '../../cloud/agents/relative-time'
import { dateTimeFormat, formatList, formatLongDay, formatNumber, numberFormat } from '../../format'
import { documentPath } from '../agent/chat/answer-changes'
import { answerProblemKey } from '../agent/chat/model'
import { jobErrorKey } from '../agent/model'
import { runReasonWords, toolWords } from '../automations/model'
import { runEndKey, runInCloudHref } from '../items/cloud-run-model'
import { timeWords } from '../items/run/run-model'
import { askPath, automationPath, automationRunPath, cloudRunPath, recoveryPath, specPath } from '../paths'
import { REPOSITORY_ERROR_KEYS } from '../recovery/model'
import { homeDocumentLabel, type HomePlace } from './home-model'
import type { Translate } from './waits'

const DAY_MS = 86_400_000

type Of<K extends AgentWorkKind> = Extract<AgentWork, { kind: K }>

export const WORK_KIND_KEYS: Readonly<Record<AgentWorkKind, string>> = {
  cloud_run: 'specs.project.atWork.kind.cloudRun',
  automation_run: 'specs.project.atWork.kind.automationRun',
  chat_answer: 'specs.project.atWork.kind.chatAnswer',
  recovery_run: 'specs.project.atWork.kind.recoveryRun',
  document_job: 'specs.project.atWork.kind.documentJob',
}

/** What a newer platform tells and this page has no words for is left out. */
export const knownWork = (items: readonly AgentWork[]): AgentWork[] => items.filter((work) => AGENT_WORK_KINDS.includes(work.kind))

/* ---- what it works on ---- */

/** A piece of the words of a line: plain, the name in it, or the link to the pull request. */
export type WorkPart = { is: 'plain' | 'name'; text: string } | { is: 'pullRequest'; text: string; href: string }

/** A sentence of `t` with its slots filled: the languages put them where they belong. */
function filled(sentence: (slots: Record<string, string>) => string, slots: Readonly<Record<string, readonly WorkPart[]>>): WorkPart[] {
  const names = Object.keys(slots)
  // characters that no text has, so that a name with braces or brackets in it stays what it is
  const mark = (at: number) => String.fromCharCode(0xe000 + at)
  const text = sentence(Object.fromEntries(names.map((name, at) => [name, mark(at)])))
  return text.split(/([\ue000-\ue00f])/).flatMap((piece): readonly WorkPart[] => {
    const at = piece.length === 1 ? piece.charCodeAt(0) - 0xe000 : -1
    if (at >= 0 && at < names.length) return slots[names[at]!]!
    return piece === '' ? [] : [{ is: 'plain', text: piece }]
  })
}

const plain = (text: string): WorkPart[] => [{ is: 'plain', text }]
const name = (text: string): WorkPart[] => [{ is: 'name', text }]

function cloudParts(work: Of<'cloud_run'>, t: Translate, locale: string): WorkPart[] {
  const isDone = work.state === 'done'
  if (!work.item) {
    const { automation } = work
    if (automation) return filled((slots) => t(isDone ? 'specs.project.atWork.taskOfDone' : 'specs.project.atWork.taskOf', slots), { what: name(automation.name) })
    return plain(t(isDone ? 'specs.project.atWork.taskDone' : 'specs.project.atWork.task'))
  }
  const what: WorkPart[] = work.story ? name(work.story) : [...name(work.item.key), { is: 'plain', text: ` ${work.item.title}` }]
  if (work.mode === 'chat') return filled((slots) => t(isDone ? 'specs.project.atWork.lookedInto' : 'specs.project.atWork.lookingInto', slots), { what })
  if (isDone && work.pullRequest) {
    const { url, number } = work.pullRequest
    const pullRequest: WorkPart = { is: 'pullRequest', href: url, text: number === null ? t('specs.project.atWork.pullRequest') : t('specs.project.atWork.pullRequestNumber', { number }) }
    return filled((slots) => t('specs.project.atWork.builtPullRequest', slots), { what: name(work.story ?? work.item.key), pullRequest: [pullRequest] })
  }
  if (work.story) {
    const count = work.moreItems + 1
    return filled((slots) => t(isDone ? 'specs.project.atWork.builtStory' : 'specs.project.atWork.buildingStory', { ...slots, count, n: formatNumber(count, { locale }) }), { what })
  }
  return filled((slots) => t(isDone ? 'specs.project.atWork.built' : 'specs.project.atWork.building', slots), { what })
}

function answerParts(work: Of<'chat_answer'>, t: Translate): WorkPart[] {
  const what = work.about ? name(homeDocumentLabel(work.about)) : null
  if (work.state === 'needs_you') {
    const count = Math.max(1, work.questions)
    return what
      ? filled((slots) => t('specs.project.atWork.asksYouAbout', { ...slots, count }), { what })
      : plain(t('specs.project.atWork.asksYou', { count }))
  }
  const isDone = work.state === 'done'
  if (!what) return plain(t(isDone ? 'specs.project.atWork.answered' : 'specs.project.atWork.answering'))
  return filled((slots) => t(isDone ? 'specs.project.atWork.answeredAbout' : 'specs.project.atWork.answeringAbout', slots), { what })
}

const JOB_KEYS: Readonly<Record<Of<'document_job'>['job'], { doing: string; did: string }>> = {
  draft: { doing: 'specs.project.atWork.job.drafting', did: 'specs.project.atWork.job.drafted' },
  refine: { doing: 'specs.project.atWork.job.refining', did: 'specs.project.atWork.job.refined' },
  analyze_requirements: { doing: 'specs.project.atWork.job.analyzing', did: 'specs.project.atWork.job.analyzed' },
  check_against_code: { doing: 'specs.project.atWork.job.checking', did: 'specs.project.atWork.job.checked' },
  feature_update: { doing: 'specs.project.atWork.job.updating', did: 'specs.project.atWork.job.updated' },
  requirement_form: { doing: 'specs.project.atWork.job.forming', did: 'specs.project.atWork.job.formed' },
}

function jobParts(work: Of<'document_job'>, t: Translate): WorkPart[] {
  const keys = JOB_KEYS[work.job]
  const label = work.document ? homeDocumentLabel(work.document) : work.spec?.name
  return filled((slots) => t(work.state === 'done' ? keys.did : keys.doing, slots), { what: label ? name(label) : plain(t('specs.project.atWork.job.document')) })
}

/** A run over a whole product has families of features from the moment when its tree was approved, also once it was stopped and where the switch is off. */
const hasBegunToWrite = (work: Of<'recovery_run'>): boolean => work.isWhole === true && work.progress !== null && work.step !== 'planning' && work.step !== 'reading'

/** What a line says, in its parts. */
export function workParts(work: AgentWork, t: Translate, locale: string): WorkPart[] {
  switch (work.kind) {
    case 'cloud_run':
      return cloudParts(work, t, locale)
    case 'automation_run':
      return filled((slots) => t(work.test ? 'specs.project.atWork.trying' : 'specs.project.atWork.automation', slots), { what: name(work.automation.name) })
    case 'chat_answer':
      return answerParts(work, t)
    case 'recovery_run': {
      const words = RECOVERY_WORDS[work.of === 'check' ? 'check' : work.isWhole ? 'whole' : 'write']
      if (work.waitsFor === 'start') return plain(t(words.plan))
      if (work.state === 'done') return plain(t(words.done))
      return plain(t(work.writing || hasBegunToWrite(work) ? 'specs.project.atWork.recovery.writing' : words.doing))
    }
    case 'document_job':
      return jobParts(work, t)
  }
}

export const partsText = (parts: readonly WorkPart[]): string => parts.map((part) => part.text).join('')

/* ---- how far it is ---- */

const STEP_KEYS: Readonly<Record<NonNullable<Of<'cloud_run' | 'automation_run' | 'chat_answer' | 'recovery_run' | 'document_job'>['step']>, string | null>> = {
  starting: 'specs.project.atWork.step.starting',
  // a cloud run
  plan: 'specs.project.atWork.step.reading',
  build: 'specs.project.atWork.step.building',
  check: 'specs.project.atWork.step.check',
  tests: 'specs.project.atWork.step.testing',
  try: 'specs.project.atWork.step.try',
  pull_request: 'specs.project.atWork.step.pullRequest',
  // an answer of the agent
  read: 'specs.project.atWork.step.reading',
  search: 'specs.project.atWork.step.searching',
  code: 'specs.project.atWork.step.code',
  write: 'specs.project.atWork.step.writing',
  ask: 'specs.project.atWork.step.asking',
  other: null,
  // a recovery run and a job: that it is at work, the line says already
  planning: 'specs.project.atWork.step.planning',
  reading: 'specs.project.atWork.step.reading',
  working: null,
}

const FAILED_STEP_KEYS: Readonly<Record<NonNullable<Of<'cloud_run'>['failedStep']>, string>> = {
  plan: 'specs.project.atWork.failedStep.other',
  build: 'specs.project.atWork.failedStep.other',
  check: 'specs.project.atWork.failedStep.check',
  tests: 'specs.project.atWork.failedStep.tests',
  try: 'specs.project.atWork.failedStep.try',
  pull_request: 'specs.project.atWork.failedStep.pullRequest',
}

/** What a run is about: rules that are checked, code that is read area by area, or a whole product from one tree of its features (it may have no code at all). */
const RECOVERY_WORDS = {
  check: { plan: 'specs.project.atWork.recovery.checkPlan', doing: 'specs.project.atWork.recovery.checking', done: 'specs.project.atWork.recovery.checked' },
  write: { plan: 'specs.project.atWork.recovery.plan', doing: 'specs.project.atWork.recovery.recovering', done: 'specs.project.atWork.recovery.recovered' },
  whole: { plan: 'specs.project.atWork.recovery.tree', doing: 'specs.project.atWork.recovery.makingTree', done: 'specs.project.atWork.recovery.written' },
} as const

const RECOVERY_WAITS_KEYS: Readonly<Record<NonNullable<Of<'recovery_run'>['waitsFor']>, string>> = {
  start: 'specs.project.atWork.waits.start',
  person: 'specs.project.atWork.waits.person',
  budget: 'specs.project.atWork.waits.runBudget',
  failures: 'specs.project.atWork.waits.failures',
  agent_unavailable: 'specs.project.atWork.waits.agent',
  part: 'specs.project.atWork.waits.part',
  model_away: 'specs.project.atWork.waits.model',
  next_day: 'specs.project.atWork.waits.nextDay',
}

/** What it waits for; null while it is at work, and where the line says it already. */
export function waitWords(work: AgentWork, t: Translate, locale: string): string | null {
  if (work.inLine) return t('specs.project.atWork.waits.workspace')
  switch (work.kind) {
    case 'cloud_run':
      switch (work.waitsFor) {
        case null:
          return null
        case 'answer':
          return t('specs.project.atWork.waits.answer')
        case 'work': {
          const { keys, count } = work.waitsForItems ?? { keys: [], count: 0 }
          const more = count - keys.length
          if (keys.length === 0) return t('specs.project.atWork.waits.otherWork')
          const items = formatList(more > 0 ? [...keys, t('specs.project.atWork.waits.moreItems', { count: more, n: formatNumber(more, { locale }) })] : keys, { locale })
          return t('specs.project.atWork.waits.work', { items })
        }
        case 'place':
          return t('specs.project.atWork.waits.place')
        case 'budget':
          return t('specs.project.atWork.waits.dayBudget')
        case 'turn':
          return t('specs.project.atWork.waits.turn')
        case 'ai':
          return t('specs.project.atWork.waits.ai')
      }
      return null
    case 'automation_run': {
      if (work.state !== 'needs_you') return null
      return t(work.decisions?.mayDecide ? 'specs.project.atWork.waits.yourDecision' : 'specs.project.atWork.waits.decision')
    }
    case 'recovery_run':
      return work.waitsFor === null ? null : t(RECOVERY_WAITS_KEYS[work.waitsFor])
    default:
      return null
  }
}

/** "0:48", as a player has it. */
export const recordingTime = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** What came of it, in few words: the recording, the suggestions, or what did not work out. */
function resultWords(work: AgentWork, t: Translate, locale: string): string[] {
  if (work.state !== 'done') return []
  if (work.kind === 'cloud_run') {
    return [
      ...(work.failedStep ? [t(FAILED_STEP_KEYS[work.failedStep])] : []),
      ...(work.recordingSeconds !== null ? [t('specs.project.atWork.video', { time: recordingTime(work.recordingSeconds) })] : []),
    ]
  }
  if (work.kind === 'document_job' && work.suggestions !== null) {
    return [work.suggestions === 0 ? t('specs.project.atWork.noSuggestions') : t('specs.project.atWork.suggestions', { count: work.suggestions, n: formatNumber(work.suggestions, { locale }) })]
  }
  return []
}

function progressWords(work: AgentWork, t: Translate, locale: string): string[] {
  // WHL-4: how many features have their page says more than how many places of the code are done
  if (work.kind === 'recovery_run' && work.writing && !isAgentWorkOver(work.state)) {
    const { written, all } = work.writing
    return [t(all === null ? 'specs.project.atWork.written' : 'specs.project.atWork.features', { count: all ?? written, done: formatNumber(written, { locale }), total: formatNumber(all ?? written, { locale }) })]
  }
  const progress = (work.kind === 'chat_answer' || work.kind === 'recovery_run') && !isAgentWorkOver(work.state) ? work.progress : null
  if (!progress) return []
  const values = { done: formatNumber(progress.done, { locale }), total: formatNumber(progress.total, { locale }), count: progress.total }
  return [t(work.kind === 'recovery_run' ? 'specs.project.atWork.areas' : 'specs.project.atWork.lines', values)]
}

/** "18 min", "2 hr, 10 min", and from a day on only the days. */
const lasting = (ms: number, t: Translate, locale: string): string =>
  ms < DAY_MS ? timeWords(ms / 1000, t, locale, 'short') : numberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'short' }).format(Math.floor(ms / DAY_MS))

/** The end of a line: "testing, 18 min", "waits for SHOP-3, 2 hr", "video 0:48, 5 minutes ago". */
export function sideWords(work: AgentWork, t: Translate, now: number, locale: string): string {
  if (isAgentWorkOver(work.state)) {
    const when = relativeTime(work.since, now, locale) ?? ''
    if (work.state === 'failed') return t('specs.project.atWork.failed', { when })
    if (work.state === 'stopped') return t('specs.project.atWork.stopped', { when })
    return [...resultWords(work, t, locale), when].join(', ')
  }
  const step = 'step' in work && work.step !== null ? STEP_KEYS[work.step] : null
  const waits = waitWords(work, t, locale)
  // a clock of this computer that is behind does not make a time below zero
  const time = lasting(Math.max(0, now - Date.parse(work.since)), t, locale)
  return [...(waits ? [waits] : step ? [t(step)] : []), ...progressWords(work, t, locale), time].join(', ')
}

/** How much of the specification is written, of 100, for a bar; null: nobody knows how much it will be. */
export const writtenShare = (work: AgentWork): number | null =>
  work.kind === 'recovery_run' && work.writing && work.writing.all && !isAgentWorkOver(work.state) ? Math.min(100, Math.round((work.writing.written / work.writing.all) * 100)) : null

/** A sentence below the line: why it failed or was stopped, or what a decision is about; null for nothing to add. */
export function belowWords(work: AgentWork, t: Translate, locale: string): string | null {
  if (work.kind === 'automation_run' && work.decisions) {
    const { tool, count } = work.decisions
    const what = toolWords(tool, (key) => t(key))
    return count > 1 ? t('specs.project.atWork.decisions', { what, count: count - 1, n: formatNumber(count - 1, { locale }) }) : what
  }
  if (work.kind === 'recovery_run' && work.writing && work.state === 'running' && work.writing.helpers > 0) {
    const { helpers, written } = work.writing
    return [t('specs.project.atWork.helpers', { count: helpers, n: formatNumber(helpers, { locale }) }), ...(written > 0 ? [t('specs.project.atWork.ready')] : [])].join(' ')
  }
  if (work.state !== 'failed' && work.state !== 'stopped') return null
  const ended = { errorCode: work.errorCode }
  switch (work.kind) {
    case 'cloud_run': {
      const key = work.state === 'stopped' && work.errorCode === null ? null : runEndKey({ ...ended, status: work.state })
      return key && t(key)
    }
    case 'automation_run': {
      const words = runReasonWords({
        ...ended,
        status: work.state === 'failed' ? 'failed' : 'canceled',
        skippedReason: null,
        webhookStatus: work.webhookStatus,
        // which kind of work the code is of, that is all these are read for
        ...(work.action === 'agent_prompt' ? { threadRef: { agentChatMessageId: work.runId } } : work.action === 'cloud_task' ? { threadRef: { cloudRunId: work.runId } } : { agentJobId: work.runId }),
      })
      // the code of a failure that has no words is on the run's page; here it would only be a riddle
      if (words?.key === 'specs.automations.runErrors.other') return t('specs.project.atWork.failedOther')
      return words && t(words.key, words.values)
    }
    case 'chat_answer': {
      const key = answerProblemKey({ ...ended, status: work.state === 'failed' ? 'failed' : 'canceled' } as Parameters<typeof answerProblemKey>[0])
      return key && t(key)
    }
    case 'recovery_run':
      return work.state === 'failed' ? t(REPOSITORY_ERROR_KEYS[(work.errorCode ?? 'internal') as keyof typeof REPOSITORY_ERROR_KEYS] ?? REPOSITORY_ERROR_KEYS.internal) : null
    case 'document_job': {
      const key = jobErrorKey({ ...ended, status: work.state === 'failed' ? 'failed' : 'canceled' } as Parameters<typeof jobErrorKey>[0])
      return key && t(key)
    }
  }
}

/* ---- where it leads ---- */

const documentHref = (document: AgentWorkDocument | null, place: HomePlace): string | null => (document ? documentPath(document, place) : null)

/** The page of the run; null for a task that is only in somebody else's workspace. */
export function workHref(work: AgentWork, place: HomePlace): string | null {
  const { orgSlug, projectKey } = place
  switch (work.kind) {
    case 'cloud_run':
      if (work.item) return cloudRunPath(orgSlug, projectKey, work.item.key, work.runId)
      if (work.workspaceId) return workspacePath(orgSlug, work.workspaceId)
      return work.automation ? automationRunPath(orgSlug, projectKey, work.automation.runId) : null
    case 'automation_run':
      return automationRunPath(orgSlug, projectKey, work.runId)
    case 'chat_answer':
      return askPath(orgSlug, projectKey, work.chatId)
    case 'recovery_run':
      return recoveryPath(orgSlug, projectKey, work.runId)
    case 'document_job':
      return documentHref(work.document, place) ?? (work.spec ? specPath(orgSlug, projectKey, work.spec.slug) : null)
  }
}

/** Where somebody who may has it done again; null for who may not. */
export function retryHref(work: AgentWork, place: HomePlace): string | null {
  if (!work.mayRetry) return null
  const { orgSlug, projectKey } = place
  if (work.kind === 'cloud_run') return work.item ? runInCloudHref(orgSlug, projectKey, work.item.key) : null
  if (work.kind === 'automation_run') return automationPath(orgSlug, projectKey, work.automation.id)
  return workHref(work, place)
}

/* ---- nothing runs ---- */

const dayIn = (at: number, timeZone: string | undefined): string => dateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at)

/** "today at 16:00", "tomorrow at 09:00", "on Friday at 16:00", "on 16 January at 16:00", with the year when it is another one, in the time zone of the person. */
export function nextTimeWords(at: string, now: number, t: Translate, locale: string, timeZone?: string): string {
  const next = Date.parse(at)
  const time = dateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(next)
  const day = dayIn(next, timeZone)
  // the days of the calendar, whatever an hour more or less does in the night when the clocks change
  const days = Math.round((Date.parse(day) - Date.parse(dayIn(now, timeZone))) / DAY_MS)
  if (days <= 0) return t('specs.project.atWork.when.today', { time })
  if (days === 1) return t('specs.project.atWork.when.tomorrow', { time })
  if (days < 7) return t('specs.project.atWork.when.weekday', { day: dateTimeFormat(locale, { weekday: 'long', timeZone }).format(next), time })
  return t('specs.project.atWork.when.date', { date: formatLongDay(at, dayIn(now, timeZone), { locale, timeZone }), time })
}

/** The line in place of the list: when the next automation starts. Null without one that is on. */
export function idleWords(automations: AgentsAtWork['automations'], now: number, t: Translate, locale: string, timeZone?: string): string | null {
  if (automations.on === 0) return null
  if (automations.nextAt === null) return t('specs.project.atWork.idle.onChange')
  if (Date.parse(automations.nextAt) <= now) return t('specs.project.atWork.idle.now')
  return t('specs.project.atWork.idle.next', { when: nextTimeWords(automations.nextAt, now, t, locale, timeZone) })
}
