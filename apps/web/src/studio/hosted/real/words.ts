/** A hosted Runtime for real work in words (RDY-6): how far it is, what stands in its way, and why something was refused. */
import type { TFunction } from 'i18next'
import type { StudioHosted, StudioHostedDomainProblem, StudioHostedDomainState, StudioHostedKeyProvider, StudioHostedPart, StudioHostedProblem, StudioHostedSize, StudioHostedState, StudioHostedStep, StudioHostedStop } from '@nexgile/platform-client'
import { formatDate } from '../../../format'
import { codeOf, reasonOf } from '../../../shell/errors'
import { studioProblem, type StudioProblem } from '../../studio-errors'
import { GOOD, STILL, WAITS } from '../trial-words'

const BAD = 'border-destructive/40 bg-destructive-tint text-destructive'

/** What stands beside the title of the page. */
export const STATES: Readonly<Record<StudioHostedState, { word: string; look: string }>> = {
  making: { word: 'studio.hosted.state.making', look: WAITS },
  ready: { word: 'studio.hosted.state.ready', look: GOOD },
  changing: { word: 'studio.hosted.state.changing', look: WAITS },
  stopped: { word: 'studio.hosted.state.stopped', look: BAD },
  leaving: { word: 'studio.hosted.state.leaving', look: WAITS },
  ending: { word: 'studio.hosted.state.ending', look: WAITS },
  ended: { word: 'studio.hosted.state.ended', look: STILL },
}

export const SIZES: Readonly<Record<StudioHostedSize, { name: string; hint: string }>> = {
  small: { name: 'studio.hosted.size.small', hint: 'studio.hosted.size.smallHint' },
  medium: { name: 'studio.hosted.size.medium', hint: 'studio.hosted.size.mediumHint' },
}

/** A cloud, and how the name of a key looks there. The names are the makers' own. */
export const CLOUDS: Readonly<Record<StudioHostedKeyProvider, { name: string; example: string }>> = {
  'aws-kms': { name: 'AWS KMS', example: 'arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab' },
  'gcp-kms': { name: 'Google Cloud KMS', example: 'projects/my-project/locations/europe-west3/keyRings/runtime/cryptoKeys/runtime' },
  'azure-key-vault': { name: 'Azure Key Vault', example: 'https://my-vault.vault.azure.net/keys/runtime' },
  'oci-vault': { name: 'OCI Vault', example: 'https://my-vault-crypto.kms.eu-frankfurt-1.oraclecloud.com/ocid1.key.oc1.eu-frankfurt-1.example' },
}

const STEPS: Readonly<Record<StudioHostedStep, { name: string; done: string; next: string }>> = {
  ordered: { name: 'studio.hosted.step.ordered', done: 'studio.hosted.step.orderedDone', next: 'studio.hosted.step.orderedNext' },
  machine: { name: 'studio.hosted.step.machine', done: 'studio.hosted.step.machineDone', next: 'studio.hosted.step.machineNext' },
  database: { name: 'studio.hosted.step.database', done: 'studio.hosted.step.databaseDone', next: 'studio.hosted.step.databaseNext' },
  keys: { name: 'studio.hosted.step.keys', done: 'studio.hosted.step.keysDone', next: 'studio.hosted.step.keysNext' },
  sign_in: { name: 'studio.hosted.step.signIn', done: 'studio.hosted.step.signInDone', next: 'studio.hosted.step.signInNext' },
  administrator: { name: 'studio.hosted.step.administrator', done: 'studio.hosted.step.administratorDone', next: 'studio.hosted.step.administratorNext' },
  release: { name: 'studio.hosted.step.release', done: 'studio.hosted.step.releaseDone', next: 'studio.hosted.step.releaseNext' },
}

/** `ours`: Nexgile works on it. `yours`: somebody of the customer has to do something. */
export type HostedHow = 'done' | 'ours' | 'yours' | 'next'
export interface HostedStepWords {
  step: StudioHostedStep
  name: string
  text: string
  how: HostedHow
}

/** The sign-in can be said at once, while the machine is still being made. The administrator and the release wait for all before them. */
export function stepsOf({ steps, signIn, problem }: Pick<StudioHosted, 'steps' | 'signIn' | 'problem'>): HostedStepWords[] {
  const now = steps.find(({ doneAt }) => doneAt === null)?.step
  return steps.map(({ step, doneAt }) => {
    const { name, done, next } = STEPS[step]
    if (doneAt !== null) return { step, name, how: 'done', text: done }
    if (step === 'sign_in' && signIn !== null) return problem === 'sign_in' ? { step, name, how: 'yours', text: 'studio.hosted.step.signInAway' } : { step, name, how: step === now ? 'ours' : 'next', text: 'studio.hosted.step.signInAsked' }
    const how: HostedHow = step === 'sign_in' ? 'yours' : step !== now ? 'next' : step === 'administrator' || step === 'release' ? 'yours' : 'ours'
    return { step, name, how, text: next }
  })
}

export const PROBLEMS: Readonly<Record<StudioHostedProblem, string>> = {
  no_room: 'studio.hosted.problem.noRoom', away: 'studio.hosted.problem.away', broken: 'studio.hosted.problem.broken', slow: 'studio.hosted.problem.slow', bucket: 'studio.hosted.problem.bucket',
  sign_in: 'studio.hosted.problem.signIn', settings: 'studio.hosted.problem.settings', key_away: 'studio.hosted.problem.keyAway', export: 'studio.hosted.problem.export', lost: 'studio.hosted.problem.lost',
}
/** What somebody of the customer has to look at. The others are ours, and it goes on by itself. */
export const THEIRS: ReadonlySet<StudioHostedProblem> = new Set(['sign_in', 'settings', 'key_away'])
export const STOPS: Readonly<Record<StudioHostedStop, string>> = { key_away: 'studio.hosted.stopped.keyAway', shut: 'studio.hosted.stopped.shut' }

export const DOMAIN_STATES: Readonly<Record<StudioHostedDomainState, string>> = {
  waiting: 'studio.hosted.domain.state.waiting', certificate: 'studio.hosted.domain.state.certificate', ready: 'studio.hosted.domain.state.ready', used: 'studio.hosted.domain.state.used',
}
export const DOMAIN_PROBLEMS: Readonly<Record<StudioHostedDomainProblem, string>> = {
  elsewhere: 'studio.hosted.domain.problem.elsewhere', nowhere: 'studio.hosted.domain.problem.nowhere', refused: 'studio.hosted.domain.problem.refused', authority_away: 'studio.hosted.domain.problem.authorityAway',
  not_renewed: 'studio.hosted.domain.problem.notRenewed',
}

export const PARTS: Readonly<Record<StudioHostedPart, string>> = {
  machine: 'studio.hosted.part.machine', volume: 'studio.hosted.part.volume', copies: 'studio.hosted.part.copies', database: 'studio.hosted.part.database', files: 'studio.hosted.part.files', keys: 'studio.hosted.part.keys',
  names: 'studio.hosted.part.names', connection: 'studio.hosted.part.connection',
}

/** Why the last one is not there any more. */
export function endOf(t: TFunction, { ended, deleted, orderedAt }: Pick<StudioHosted, 'ended' | 'deleted' | 'orderedAt'>): string {
  const date = formatDate(deleted?.at ?? orderedAt)
  if (ended?.why === 'over') return t('studio.hosted.ended.over', { date })
  return ended?.by ? t('studio.hosted.ended.asked', { name: ended.by.name || t('studio.changes.maker.nobody'), date }) : t('studio.hosted.ended.askedBySomebody', { date })
}

const REASONS: Readonly<Record<string, string>> = {
  changed: 'studio.hosted.refused.changed', leaving: 'studio.hosted.refused.leaving', key_away: 'studio.hosted.refused.keyAway', shut: 'studio.hosted.refused.shut', is_there: 'studio.hosted.refused.isThere',
  no_domains: 'studio.hosted.refused.noDomains', domain_not_ready: 'studio.hosted.refused.domainNotReady', nothing_yet: 'studio.hosted.refused.nothingYet', busy: 'studio.hosted.refused.busy', not_leaving: 'studio.hosted.refused.notLeaving',
  not_made: 'studio.hosted.refused.notMade',
}
export const isChanged = (error: unknown): boolean => reasonOf(error) === 'changed'

/** What the service found in what somebody sent: a sentence for each place. */
export const foundIn = (error: unknown): Array<{ path: string; message: string }> => {
  if (codeOf(error) !== 'validation_failed') return []
  const { details } = error as { details?: unknown }
  return Array.isArray(details) ? details.flatMap((one: { path?: unknown; message?: unknown }) => (typeof one?.path === 'string' && typeof one.message === 'string' ? [{ path: one.path, message: one.message }] : [])) : []
}

export function hostedProblem(error: unknown): StudioProblem {
  const key = codeOf(error) === 'conflict' ? REASONS[reasonOf(error) ?? ''] : undefined
  return key ? { key } : studioProblem(error)
}
