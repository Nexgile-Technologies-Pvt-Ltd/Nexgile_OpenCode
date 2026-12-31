/**
 * PRQ-7: the rules and words of a key that signs commits, without React: the organisation's on `/o/<slug>/settings/git` and a person's own
 * on `/account/git-accounts` (docs/cloud/signed-commits.md).
 */
import {
  Email,
  SIGNING_CHANGE_DAYS_MAX,
  SIGNING_KEY_TEXT_MAX,
  type AddSigningKeyBody,
  type SignatureDoubt,
  type SigningCheck,
  type SigningKey,
  type SigningKeyProblem,
  type SigningPlace,
  type SpecsRepositoryProvider,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf } from '../../shell/errors'
import { hostNameKey } from '../../shell/git-host-name'
import { localDay } from '../audit-filters'
import type { FieldProblems } from '../components/use-checked-form'
import { hostRefusal, type HostRefusal } from '../pages/host-connection-model'
import { startOfLocalDay } from '../pages/secret-rules'

export type Translate = (key: string, values?: Record<string, string | number>) => string

/** `ssh-ed25519 AAAAC3Nz…q9Xw nexgile@acme-dev`: keys of one kind begin alike, so the end tells them apart. */
export function shortKey(publicKey: string): string {
  const [kind = '', body = '', ...comment] = publicKey.split(' ')
  return [kind, body.length > 16 ? `${body.slice(0, 8)}…${body.slice(-4)}` : body, ...comment].join(' ')
}

/** A Git server, also one that Nexgile knows as Git alone. */
export interface Server {
  provider: SpecsRepositoryProvider
  host: string
}
/** GitHub and gitlab.com are known by their names, every other server by its address. */
export const placeName = ({ provider, host }: Server, t: Translate): string => (provider === 'github' || host === 'gitlab.com' ? t(hostNameKey(provider)) : host)

/** Whether a server says of a commit that its signature is good (`git/signing/hosts.ts` of the platform). */
export const saysSignatures = ({ provider }: Pick<Server, 'provider'>): boolean => provider === 'github' || provider === 'gitlab'

export interface Mark {
  tone: 'good' | 'bad' | 'open'
  text: string
}

/** What the servers said of a key, in a few words beside it; null: none of them says anything about signatures. */
export function markOf(places: readonly SigningPlace[], which: 'check' | 'nextCheck', t: Translate): Mark | null {
  const said = (result: SigningCheck['result']) => places.filter(place => place[which]?.result === result)
  const [bad] = said('unverified')
  if (bad) return { tone: 'bad', text: t('web.settings.git.signing.mark.unverified', { host: placeName(bad, t) }) }
  const good = said('verified')
  if (good.length === 1) return { tone: 'good', text: t('web.settings.git.signing.mark.verified', { host: placeName(good[0]!, t) }) }
  if (good.length > 1) return { tone: 'good', text: t('web.settings.git.signing.mark.verifiedMany', { number: formatNumber(good.length) }) }
  return places.some(saysSignatures) ? { tone: 'open', text: t('web.settings.git.signing.mark.open') } : null
}

const DOUBTS: Readonly<Record<SignatureDoubt, string>> = {
  unknown_key: 'web.settings.git.signing.doubt.unknownKey',
  no_account: 'web.settings.git.signing.doubt.noAccount',
  address: 'web.settings.git.signing.doubt.address',
  ended: 'web.settings.git.signing.doubt.ended',
  other: 'web.settings.git.signing.doubt.other',
}
/** ... in the narrow column of the last commits. */
export const SHORT_DOUBTS: Readonly<Record<SignatureDoubt, string>> = {
  unknown_key: 'web.settings.git.lastCommits.doubt.unknownKey',
  no_account: 'web.settings.git.lastCommits.doubt.noAccount',
  address: 'web.settings.git.lastCommits.doubt.address',
  ended: 'web.settings.git.lastCommits.doubt.ended',
  other: 'web.settings.git.lastCommits.doubt.other',
}

/** What a server said, and what to do next. */
export function checkWords(check: Pick<SigningCheck, 'result' | 'doubt' | 'said'>, place: Server, email: string, t: Translate): string {
  const values = { host: placeName(place, t), email }
  switch (check.result) {
    case 'verified': return t('web.settings.git.signing.result.verified', values)
    case 'unverified': return t(DOUBTS[check.doubt ?? 'other'], values)
    case 'unsaid': return t('web.settings.git.signing.result.unsaid', values)
    case 'refused': return check.said ? t('web.settings.git.signing.result.refusedWhy', { ...values, said: check.said }) : t('web.settings.git.signing.result.refused', values)
    case 'away': return t('web.settings.git.signing.result.away', values)
  }
}

/** Where an account enters the key at each server, and what to choose there. */
export function enterWords({ provider, product, keyPage }: Pick<SigningPlace, 'provider' | 'product' | 'keyPage'>): string {
  if (keyPage === null) return 'web.settings.git.signing.enter.none'
  switch (provider) {
    case 'github': return 'web.settings.git.signing.enter.github'
    case 'gitlab': return 'web.settings.git.signing.enter.gitlab'
    default: return product === 'data_center' ? 'web.settings.git.signing.enter.bitbucketServer' : 'web.settings.git.signing.enter.bitbucket'
  }
}

/** Whose key it is: the organisation's goes with an account at the Git servers, a person's with their own there. */
export type KeyOwner = 'organisation' | 'person'

export interface NewKeyForm extends Record<NewKeyField, string> {
  source: 'make' | 'bring'
  when: 'later' | 'now'
}
export type NewKeyField = 'source' | 'privateKey' | 'name' | 'email' | 'when' | 'day'

export interface NewKeyFor {
  owner: KeyOwner
  /** The key that signs now: the new one takes its place. */
  key: Pick<SigningKey, 'id'> | null
}
const asksAccount = ({ owner, key }: NewKeyFor) => owner === 'organisation' && key === null

/** The new key is entered at the servers first, so a change waits for a week unless somebody says otherwise. */
const FIRST_DAYS = 7
export const dayFrom = (now: Date, days: number): string => localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))
export const newKeyForm = (now: Date): NewKeyForm => ({ source: 'make', privateKey: '', name: '', email: '', when: 'later', day: dayFrom(now, FIRST_DAYS) })
export const withoutPrivate = (form: NewKeyForm): NewKeyForm => ({ ...form, privateKey: '' })

export const NEW_KEY_LABELS: Readonly<Record<NewKeyField, string>> = {
  source: 'web.settings.git.signing.new.source',
  privateKey: 'web.settings.git.signing.new.privateKey',
  name: 'web.settings.git.signing.new.name',
  email: 'web.settings.git.signing.new.email',
  when: 'web.settings.git.signing.new.when',
  day: 'web.settings.git.signing.new.day',
}

const NAME_MAX = 200
/** As the platform takes them (`SigningAccountBody`). */
export function accountProblems({ name, email }: { name: string; email: string }): FieldProblems<'name' | 'email'> {
  const problems: FieldProblems<'name' | 'email'> = {}
  if (!name.trim()) problems.name = { key: 'web.settings.git.signing.problem.nameMissing' }
  else if (name.trim().length > NAME_MAX || /[<>]/.test(name)) problems.name = { key: 'web.settings.git.signing.problem.nameInvalid' }
  if (!email.trim()) problems.email = { key: 'web.settings.git.signing.problem.emailMissing' }
  else if (!Email.safeParse(email.trim()).success) problems.email = { key: 'web.settings.git.signing.problem.emailInvalid' }
  return problems
}

export function newKeyProblems(what: NewKeyFor, form: NewKeyForm, now: Date): FieldProblems<NewKeyField> {
  const problems: FieldProblems<NewKeyField> = asksAccount(what) ? accountProblems(form) : {}
  if (form.source === 'bring') {
    if (!form.privateKey.trim()) problems.privateKey = { key: 'web.settings.git.signing.problem.privateKeyMissing' }
    else if (form.privateKey.length > SIGNING_KEY_TEXT_MAX) problems.privateKey = { key: KEY_PROBLEMS.not_a_key }
  }
  if (what.key && form.when === 'later') {
    const at = startOfLocalDay(form.day)
    if (!at || at.getTime() <= now.getTime() || form.day > dayFrom(now, SIGNING_CHANGE_DAYS_MAX)) problems.day = { key: 'web.settings.git.signing.problem.day', values: { days: SIGNING_CHANGE_DAYS_MAX } }
  }
  return problems
}

/** What goes out; the start of the chosen day is one where the person is. */
export function newKeyBody(what: NewKeyFor, form: NewKeyForm): AddSigningKeyBody {
  const at = what.key && form.when === 'later' ? startOfLocalDay(form.day) : null
  return {
    replaces: what.key?.id ?? null,
    ...(form.source === 'bring' ? { privateKey: form.privateKey } : {}),
    ...(at ? { changesAt: at.toISOString() } : {}),
    ...(asksAccount(what) ? { account: { name: form.name.trim(), email: form.email.trim() } } : {}),
  }
}

export const KEY_PROBLEMS: Readonly<Record<SigningKeyProblem, string>> = {
  not_a_key: 'web.settings.git.signing.problem.notAKey',
  public_half: 'web.settings.git.signing.problem.publicHalf',
  passphrase: 'web.settings.git.signing.problem.passphrase',
  putty: 'web.settings.git.signing.problem.putty',
  kind: 'web.settings.git.signing.problem.kind',
  too_short: 'web.settings.git.signing.problem.tooShort',
  already_here: 'web.settings.git.signing.problem.alreadyHere',
}

const FIELD_OF: Readonly<Record<string, NewKeyField>> = { privateKey: 'privateKey', changesAt: 'day', 'account.name': 'name', 'account.email': 'email' }

export interface SigningRefusal extends HostRefusal<NewKeyField> {
  /** Somebody else changed the key at the same moment, or it is gone: what the page shows is not so any more. */
  isStale?: true
}

export function signingRefusal(error: unknown): SigningRefusal {
  if (codeOf(error) === 'conflict') return { key: 'web.settings.git.signing.problem.changed', isStale: true }
  const found = hostRefusal<NewKeyField>(error, KEY_PROBLEMS, path => (Object.hasOwn(FIELD_OF, path) ? FIELD_OF[path]! : null))
  return found.gone ? { key: 'web.settings.git.signing.problem.changed', isStale: true } : found
}
