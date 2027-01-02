/** What an owner or administrator may set up, and how far it is (docs/cloud/home.md). Without React. */
import { SETUP_HANDOVER_COLLEAGUES, memberAllows, type MemberStanding, type OrgSetup, type SetupHandover, type SetupHandoverStepName } from '@nexgile/platform-client'
import { formatDate, formatDollars } from '../format'
import { serverNow } from '../server-clock'
import type { Words } from './waiting-words'

export const SETUP_STEPS = ['ai', 'people', 'signIn', 'git', 'limits'] as const
export type SetupStepId = (typeof SETUP_STEPS)[number]

export interface SetupStep {
  id: SetupStepId
  name: string
  state: Words
  done: boolean
  /** The page of the settings where it is done, and the words of its button. */
  page: string
  /** The part of that page: `#invite` for the form that invites people, `#connect` for the one that connects an AI model. */
  part?: string
  action: string
  /** What it is called when it is handed over to a colleague (docs/cloud/setup.md); null for a step that stays here. */
  handStep: SetupHandoverStepName | null
  /** The colleagues who have it now or have the link to it, and, while it is not done, those who had it in the last days. */
  handovers: readonly SetupHandover[]
  /** What the colleagues are doing, in one line. */
  handed: Words | null
}

/** What it takes to finish a step: a model's key is a secret of the organisation, and the limits are a setting of it. */
const NEEDS: Readonly<Record<SetupStepId, string>> = { ai: 'secret.org.manage', people: 'member.invite', signIn: 'org.sso.manage', git: 'git.installation.manage', limits: 'org.update' }

const HAND_STEPS: Readonly<Record<SetupStepId, SetupHandoverStepName | null>> = { ai: null, people: null, signIn: 'sign_in', git: 'git', limits: 'limits' }

/** `sent`: the link is with them. `opened`: they are on it. `finished`: they said that they are done. `unopened`, `unfinished`: their days are over. */
export type HandoverState = 'sent' | 'opened' | 'finished' | 'unopened' | 'unfinished'

export function handoverState(handover: SetupHandover, now: number): HandoverState {
  if (handover.finishedAt) return 'finished'
  const isOver = Date.parse(handover.expiresAt) <= now
  return handover.acceptedAt ? (isOver ? 'unfinished' : 'opened') : isOver ? 'unopened' : 'sent'
}

export const isOpen = (handover: SetupHandover, now: number) => handover.finishedAt === null && Date.parse(handover.expiresAt) > now

/** What a step says of one colleague. `isDone`: the step is, whoever did it, so the link that still works stands for nothing that is left (QAL-1). */
export function handedWords(handover: SetupHandover, now: number, isDone = false): Words {
  const state = handoverState(handover, now)
  if (handover.notArrived && state === 'sent' && !isDone) return { key: 'web.setup.handed.notArrived', values: { email: handover.email } }
  return { key: `web.setup.handed.${isDone && (state === 'sent' || state === 'opened') ? 'notNeeded' : state}`, values: { email: handover.email, date: formatDate(handover.finishedAt ?? handover.expiresAt) } }
}

/** The line about all of them: somebody who is done comes first, because the step waits for whoever reads it then. */
function handedLine(handovers: readonly SetupHandover[], now: number): Words | null {
  const open = handovers.filter(one => isOpen(one, now))
  if (open.length > 1) return { key: 'web.setup.handed.several', values: { count: open.length } }
  const one = handovers.find(handover => handover.finishedAt) ?? open[0] ?? handovers[0]
  return one ? handedWords(one, now) : null
}

/** Whether one more colleague may get it. */
export const hasRoom = (step: Pick<SetupStep, 'handovers'>, now: number): boolean => step.handovers.filter(one => isOpen(one, now)).length < SETUP_HANDOVER_COLLEAGUES

const usd = (amount: number) => formatDollars(amount)

/**
 * The steps for this person. A personal space has nobody to invite and no company sign-in. A plan without a company sign-in
 * leaves that step out: nobody can finish it. Somebody sees the steps that they can finish: company sign-in is the owner's. An organisation that uses no AI has
 * decided about the model, and has no limits to look at.
 */
export function setupSteps(setup: OrgSetup, { personal, who, usesAi }: { personal: boolean; who: MemberStanding; usesAi: boolean }, now = serverNow()): SetupStep[] {
  const { people, git, limits } = setup
  const steps: (Omit<SetupStep, 'handStep' | 'handovers' | 'handed'> | null)[] = [
    !usesAi ? { id: 'ai', name: 'web.home.setup.ai.name', page: 'ai', done: true, state: { key: 'web.home.setup.ai.unused' }, action: 'web.home.setup.change' } : {
      id: 'ai', name: 'web.home.setup.ai.name', page: 'ai', ...(setup.aiModel === 'own' ? {} : { part: '#connect' }), done: setup.aiModel !== 'none',
      state: { key: setup.aiModel === 'own' ? 'web.home.setup.ai.own' : setup.aiModel === 'starter' ? 'web.home.setup.ai.starter' : 'web.home.setup.ai.none' },
      action: setup.aiModel === 'own' ? 'web.home.setup.change' : setup.aiModel === 'starter' ? 'web.home.setup.ai.useOwn' : 'web.home.setup.ai.connect',
    },
    personal ? null : {
      id: 'people', name: 'web.home.setup.people.name', page: 'members', part: '#invite', done: people.members > 1 || people.invited > 0,
      state: people.invited > 0
        ? { key: 'web.home.setup.people.invited', values: { count: people.invited } }
        : people.members > 1 ? { key: 'web.home.setup.people.members', values: { count: people.members } } : { key: 'web.home.setup.people.alone' },
      action: 'web.home.setup.people.invite',
    },
    personal || setup.signIn === 'not_in_plan' ? null : {
      id: 'signIn', name: 'web.home.setup.signIn.name', page: 'sso', done: setup.signIn === 'on',
      state: { key: setup.signIn === 'on' ? 'web.home.setup.signIn.on' : setup.signIn === 'domain' ? 'web.home.setup.signIn.domain' : 'web.home.setup.signIn.off' },
      action: setup.signIn === 'off' ? 'web.home.setup.setUp' : setup.signIn === 'on' ? 'web.home.setup.change' : 'web.home.setup.goOn',
    },
    {
      id: 'git', name: 'web.home.setup.git.name', page: 'git', done: git.connections > 0,
      state: git.connections > 0 ? { key: 'web.home.setup.git.repositories', values: { count: git.repositories } } : { key: 'web.home.setup.git.none' },
      action: git.connections > 0 ? 'web.home.setup.change' : 'web.home.setup.git.connect',
    },
    !usesAi ? null : {
      id: 'limits', name: 'web.home.setup.limits.name', page: 'ai', done: limits.policySaved && !limits.withoutPrice,
      // a limit in dollars counts what a model costs: without a price it stops nothing, and saying "up to $5" would be wrong
      state: limits.withoutPrice
        ? { key: 'web.home.setup.limits.noPrice' }
        : { key: limits.policySaved ? 'web.home.setup.limits.saved' : 'web.home.setup.limits.defaults', values: { task: usd(limits.taskLimitUsd), day: usd(limits.dayLimitUsd) } },
      action: limits.withoutPrice ? 'web.home.setup.limits.enterPrice' : limits.policySaved ? 'web.home.setup.change' : 'web.home.setup.limits.review',
    },
  ]
  return steps.filter(step => step !== null).filter(step => memberAllows(who, NEEDS[step.id])).map((step) => {
    const handStep = personal ? null : HAND_STEPS[step.id]
    const handovers = setup.handovers.filter(one => one.step === handStep && (!step.done || isOpen(one, now)))
    return { ...step, handStep, handovers, handed: step.done ? null : handedLine(handovers, now) }
  })
}
