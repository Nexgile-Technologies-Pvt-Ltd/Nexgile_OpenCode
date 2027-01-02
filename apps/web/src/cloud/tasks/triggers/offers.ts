/** AUT-2: the starts that a task can be given, as the search under **When …** lists them: what is connected first, each in its group. No React, no window. */
import { TRIGGER_CATALOGUE, TRIGGER_GROUPS, type TaskTriggerOffer, type TriggerGroup, type TriggerSystem, type TriggerType } from '@nexgile/platform-client'
import { SYSTEM_NAMES, TRIGGER_GROUP_NAMES, TRIGGER_NAMES } from '../../../shell/trigger-names'
import type { Translate } from './trigger-words'
import { folded } from '../../../shell/find-words'

export interface Offer {
  type: TriggerType
  /** `own`: a setting of the task itself. `there`: the task has it already, and has only one. */
  state: TaskTriggerOffer['state'] | 'own' | 'there'
  connected: readonly TriggerSystem[]
  /** The one tool that was asked for by its name. */
  system: TriggerSystem | null
}
export interface OfferGroup {
  group: TriggerGroup
  offers: Offer[]
}

/** Other words for the same, by which it is found too. */
const FIND: Readonly<Record<TriggerGroup, string>> = {
  time: 'cloud.taskStarts.triggers.find.time',
  outside: 'cloud.taskStarts.triggers.find.outside',
  messages: 'cloud.taskStarts.triggers.find.messages',
  numbers: 'cloud.taskStarts.triggers.find.numbers',
  alarms: 'cloud.taskStarts.triggers.find.alarms',
  tickets: 'cloud.taskStarts.triggers.find.tickets',
  code: 'cloud.taskStarts.triggers.find.code',
  documents: 'cloud.taskStarts.triggers.find.documents',
  work: 'cloud.taskStarts.triggers.find.work',
  tests: 'cloud.taskStarts.triggers.find.tests',
  approvals: 'cloud.taskStarts.triggers.find.approvals',
}

/** Other words for a kind of its own. */
const FIND_TYPE: Readonly<Partial<Record<TriggerType, string>>> = {
  code_push: 'cloud.taskStarts.triggers.find.push',
  github_event: 'cloud.taskStarts.triggers.find.push',
  pr_opened: 'cloud.taskStarts.triggers.find.requests',
  pr_updated: 'cloud.taskStarts.triggers.find.requests',
  pr_merged: 'cloud.taskStarts.triggers.find.requests',
  pr_draft: 'cloud.taskStarts.triggers.find.requests',
  review_given: 'cloud.taskStarts.triggers.find.requests',
  comment_written: 'cloud.taskStarts.triggers.find.comments',
  ci_finished: 'cloud.taskStarts.triggers.find.checks',
  release_published: 'cloud.taskStarts.triggers.find.releases',
  deployment_finished: 'cloud.taskStarts.triggers.find.deployments',
  issue_opened: 'cloud.taskStarts.triggers.find.issues',
  issue_labeled: 'cloud.taskStarts.triggers.find.issues',
}

/** Something that was not there before: people look for "new comment", and not for "a comment is written". */
const IS_NEW: ReadonlySet<TriggerType> = new Set(['document_created', 'work_item_created', 'knowledge_file_added', 'feedback_created', 'test_case_created', 'bug_reported', 'pr_opened', 'comment_written', 'release_published', 'issue_opened'])

const isReady = ({ state }: Offer): boolean => state !== 'connect' && state !== 'ask' && state !== 'link'

/** Every word that was typed must stand somewhere in the name, the group, its other words or a tool of a start. */
export function offersFor(all: readonly Omit<Offer, 'system'>[], q: string, t: Translate): OfferGroup[] {
  const wanted = folded(q).split(/[^\p{L}\p{N}-]+/u).filter(Boolean)
  const found = all.flatMap((offer): Offer[] => {
    const { group, systems } = TRIGGER_CATALOGUE[offer.type]
    const named = systems.find((system) => wanted.some((word) => word.length > 2 && folded(SYSTEM_NAMES[system]).includes(word))) ?? null
    const text = folded([t(TRIGGER_NAMES[offer.type]), t(TRIGGER_GROUP_NAMES[group]), t(FIND[group]), ...(FIND_TYPE[offer.type] ? [t(FIND_TYPE[offer.type]!)] : []), ...(IS_NEW.has(offer.type) ? [t('cloud.taskStarts.triggers.find.isNew')] : []), ...systems.map((system) => SYSTEM_NAMES[system])].join(' '))
    return wanted.every((word) => text.includes(word)) ? [{ ...offer, system: named }] : []
  })
  const groups = TRIGGER_GROUPS.map((group) => {
    const offers = found.filter((offer) => TRIGGER_CATALOGUE[offer.type].group === group)
    return { group, offers: [...offers.filter(isReady), ...offers.filter((offer) => !isReady(offer))] }
  }).filter(({ offers }) => offers.length > 0)
  // the groups in which something can be chosen now come first; the order within stays the catalogue's
  return [...groups.filter(({ offers }) => offers.some(isReady)), ...groups.filter(({ offers }) => !offers.some(isReady))]
}
