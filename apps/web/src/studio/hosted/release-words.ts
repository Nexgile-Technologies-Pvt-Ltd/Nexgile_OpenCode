/** A release in the trial in words (HST-2): what it finds there, how far it is, and where one tries it. The four steps are those of the drawing. */
import type { TFunction } from 'i18next'
import { STUDIO_TRIAL_LIMITS, type StudioTrialObstacle, type StudioTrialPlan, type StudioTrialRelease, type StudioTrialReleaseProblem, type StudioTrialSendRefusal, type StudioTrialState } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { nameOr } from '../release/words'

export const OBSTACLES: Readonly<Record<StudioTrialObstacle, string>> = {
  code: 'studio.trial.try.obstacle.code', knowledge_base: 'studio.trial.try.obstacle.knowledgeBase', by_meaning: 'studio.trial.try.obstacle.byMeaning', model_label: 'studio.trial.try.obstacle.modelLabel',
  other_packages: 'studio.trial.try.obstacle.otherPackages',
}

/** What is wrong with sending it now, or null for what the page says in another way. */
export function refusedNow(t: TFunction, refusal: StudioTrialSendRefusal | null): string | null {
  switch (refusal) {
    case 'at_limit': return t('studio.trial.try.atLimit')
    case 'ending': return t('studio.trial.try.ending')
    case 'none_left': return t('studio.trial.offer.none', { count: STUDIO_TRIAL_LIMITS.perOrganization })
    default: return null
  }
}

const PROBLEMS: Readonly<Record<StudioTrialReleaseProblem, string>> = {
  not_there: 'studio.trial.way.problem.notThere', away: 'studio.trial.way.problem.away', failed: 'studio.trial.way.problem.failed', refused: 'studio.trial.way.problem.refused', cannot: 'studio.trial.way.problem.cannot',
  taken_back: 'studio.trial.way.problem.takenBack', systems: 'studio.trial.way.problem.systems',
}
/** Another try cannot help. */
const FINAL: ReadonlySet<StudioTrialReleaseProblem> = new Set(['cannot', 'taken_back'])
export const canTryAgain = ({ state, problem, isTakenBack }: Pick<StudioTrialRelease, 'state' | 'problem' | 'isTakenBack'>): boolean => state === 'failed' && !isTakenBack && !(problem !== null && FINAL.has(problem))

export function problemWords(t: TFunction, { state, problem, said }: Pick<StudioTrialRelease, 'state' | 'problem' | 'said'>): string | null {
  if (problem === null) return null
  return [t(PROBLEMS[problem]), said, state === 'waiting' && t('studio.trial.way.goesOn')].filter(Boolean).join(' ')
}

const titles = (systems: StudioTrialPlan['systems']): string => formatList(systems.map(({ title }) => title))
/** The systems that it uses, by what becomes of them in a trial. */
export function systemsOf({ systems }: Pick<StudioTrialPlan, 'systems'>) {
  const [madeUp, leftOut] = [systems.filter((one) => one.madeUp !== null), systems.filter((one) => one.madeUp === null)]
  return { madeUp, leftOut, madeUpNames: titles(madeUp), leftOutNames: titles(leftOut) }
}

export type WayStep = 'signed' | 'sent' | 'systems' | 'ready'
export interface WayStepWords {
  step: WayStep
  title: string
  /** Each a line of its own. */
  more: string[]
  /** `yours`: now it is the person's turn. Whoever may not open the trial has none, and the last step is `done` for them. */
  how: 'done' | 'now' | 'next' | 'failed' | 'yours'
}

const WAITS_FOR: Readonly<Partial<Record<StudioTrialState, string>>> = { making: 'studio.trial.way.sent.making', sleeping: 'studio.trial.way.sent.waking', waking: 'studio.trial.way.sent.waking' }

export function wayOf(t: TFunction, release: StudioTrialRelease, trial: StudioTrialState, mayUse: boolean): WayStepWords[] {
  const { version, forTests, approvedBy, isTakenBack, state, problem, activeAt, plan, answered, ownData } = release
  const { madeUp, madeUpNames, leftOut, leftOutNames } = systemsOf(plan)
  const said = problemWords(t, release)
  const isActive = activeAt !== null && state !== 'waiting' && (problem === null || problem === 'systems')
  const silent = madeUp.filter(({ name }) => !answered.includes(name))
  const begunAnew = madeUp.filter(({ name }) => ownData.includes(name))
  const areThere = isActive && silent.length === 0
  const ways = waysOf(release)
  const [talks, begins] = [ways.some(({ kind }) => kind === 'chat'), ways.some(({ kind }) => kind === 'start')]
  const next = talks && begins ? 'studio.trial.way.ready.both' : talks ? 'studio.trial.way.ready.chat' : begins ? 'studio.trial.way.ready.start' : 'studio.trial.way.ready.none'
  return [
    {
      step: 'signed', how: 'done', title: t('studio.trial.way.signed', { version }),
      more: [forTests ? t('studio.trial.way.signed.forTests') : approvedBy ? t('studio.trial.way.signed.by', { name: nameOr(t, approvedBy) }) : t('studio.trial.way.signed.bySomebody')],
    },
    {
      step: 'sent', how: isActive ? 'done' : state === 'failed' ? 'failed' : 'now', title: t('studio.trial.way.sent'),
      more: [isActive ? t('studio.trial.way.sent.done') : said ?? t(WAITS_FOR[trial] ?? 'studio.trial.way.sent.now')],
    },
    {
      step: 'systems', how: areThere ? 'done' : isActive ? 'failed' : 'next', title: t(madeUp.length > 0 || leftOut.length > 0 ? 'studio.trial.way.systems' : 'studio.trial.way.systems.none'),
      more: [...(isActive && !areThere ? [said, t('studio.trial.way.systems.silent', { names: titles(silent) })] : [madeUpNames]), begunAnew.length > 0 && t('studio.trial.way.systems.ownData', { count: begunAnew.length, names: titles(begunAnew) }), leftOut.length > 0 && t('studio.trial.way.systems.leftOut', { names: leftOutNames })].filter((line): line is string => Boolean(line)),
    },
    // nothing new starts with one that was taken back
    { step: 'ready', how: !areThere || isTakenBack ? 'next' : mayUse ? 'yours' : 'done', title: t('studio.trial.way.ready'), more: [t(mayUse ? next : 'studio.trial.whoOpens')] },
  ]
}

/** A page of the trial where one tries the release. */
export interface Way {
  kind: 'chat' | 'start'
  id: string
  title: string
  example: string | null
  to: string
}

const AREA = 'trial'
/** The first of each kind come before the others: a page shows two at once. */
export function waysOf({ package: name, plan: { chats, starts } }: Pick<StudioTrialRelease, 'package' | 'plan'>): Way[] {
  const talks = chats.map(({ agent, title }): Way => ({ kind: 'chat', id: agent, title, example: null, to: `/work/${AREA}/chat/new/${[name, agent].map(encodeURIComponent).join('/')}` }))
  const begins = starts.map(({ workflow, trigger, title, example }): Way => ({
    kind: 'start', id: `${workflow}.${trigger}`, title, example: example?.title ?? null,
    to: `/areas/${AREA}/starts/${encodeURIComponent(`${name}.${workflow}.${trigger}`)}${example ? `?${new URLSearchParams({ example: example.id })}` : ''}`,
  }))
  return [...talks.slice(0, 1), ...begins.slice(0, 1), ...talks.slice(1), ...begins.slice(1)]
}

/** What stands on the button. With several of a kind, each has its name. */
export function wayWords(t: TFunction, way: Way, ways: readonly Way[]): string {
  if (way.kind === 'chat') return ways.filter(({ kind }) => kind === 'chat').length > 1 ? t('studio.trial.way.talkTo', { title: way.title }) : t('studio.trial.way.openChat')
  return way.example === null ? t('studio.trial.way.openForm', { title: way.title }) : t('studio.trial.way.withExample', { title: way.example })
}
