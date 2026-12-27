/** What an owner or administrator may set up, and how far it is (docs/cloud/home.md). Without React. */
import type { OrgRole, OrgSetup, SetupHandover, SetupHandoverStepName } from '@nexgile/platform-client'
import { formatDate, formatMoney } from '../format'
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
  /** The part of that page, `#invite` for the form that invites people. */
  part?: string
  action: string
  /** What it is called when it is handed over to a colleague (docs/cloud/setup.md); null for a step that stays here. */
  handStep: SetupHandoverStepName | null
  /** Who has it now, or has the link to it. */
  handover: SetupHandover | null
}

const HAND_STEPS: Readonly<Record<SetupStepId, SetupHandoverStepName | null>> = { ai: null, people: null, signIn: 'sign_in', git: 'git', limits: 'limits' }

/** What a step says while a colleague has it. */
export function handedWords(handover: SetupHandover): Words {
  return { key: handover.acceptedAt ? 'web.setup.handed.opened' : 'web.setup.handed.sent', values: { email: handover.email, date: formatDate(handover.expiresAt) } }
}

const usd = (amount: number) => formatMoney(Math.round(amount * 100), 'USD')

/**
 * The steps for this person. A personal space has nobody to invite and no company sign-in. A plan without a company sign-in
 * leaves that step out: nobody can finish it. Company sign-in is the owner's (`org.sso.manage`).
 */
export function setupSteps(setup: OrgSetup, { personal, role }: { personal: boolean; role: OrgRole }): SetupStep[] {
  const { people, git, limits } = setup
  const steps: (Omit<SetupStep, 'handStep' | 'handover'> | null)[] = [
    {
      id: 'ai', name: 'web.home.setup.ai.name', page: 'ai', done: setup.aiModel !== 'none',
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
    personal || setup.signIn === 'not_in_plan' || role !== 'owner' ? null : {
      id: 'signIn', name: 'web.home.setup.signIn.name', page: 'sso', done: setup.signIn === 'on',
      state: { key: setup.signIn === 'on' ? 'web.home.setup.signIn.on' : setup.signIn === 'domain' ? 'web.home.setup.signIn.domain' : 'web.home.setup.signIn.off' },
      action: setup.signIn === 'off' ? 'web.home.setup.setUp' : setup.signIn === 'on' ? 'web.home.setup.change' : 'web.home.setup.goOn',
    },
    {
      id: 'git', name: 'web.home.setup.git.name', page: 'git', done: git.connections > 0,
      state: git.connections > 0 ? { key: 'web.home.setup.git.repositories', values: { count: git.repositories } } : { key: 'web.home.setup.git.none' },
      action: git.connections > 0 ? 'web.home.setup.change' : 'web.home.setup.git.connect',
    },
    {
      id: 'limits', name: 'web.home.setup.limits.name', page: 'ai', done: limits.policySaved,
      state: { key: limits.policySaved ? 'web.home.setup.limits.saved' : 'web.home.setup.limits.defaults', values: { task: usd(limits.taskLimitUsd), day: usd(limits.dayLimitUsd) } },
      action: limits.policySaved ? 'web.home.setup.change' : 'web.home.setup.limits.review',
    },
  ]
  return steps.filter(step => step !== null).map((step) => {
    const handStep = personal ? null : HAND_STEPS[step.id]
    const handover = setup.handovers.find(one => one.step === handStep) ?? null
    return { ...step, handStep, handover, state: handover && !step.done ? handedWords(handover) : step.state }
  })
}
