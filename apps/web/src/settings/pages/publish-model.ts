/**
 * The rules of the places that approved specs are published to (SRC-17, #920), without React: the form's fields and what is
 * wrong with them, the request it makes, and the words for each right and refusal.
 *
 * The form is the one of a connection (connection-model.ts); its `places` holds the one place, a space or a folder.
 */
import { PUBLISH_TARGET_RIGHTS, PUBLISHING_LIMITS, type PublishTarget, type PublishTargetCreateBody, type PublishTargetCredentialBody, type PublishTargetKind } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { connectProblems, createBody, credentialBody, credentialField, nameProblem, problemKey, type ConnectionField, type ConnectionForm, type FormProblems } from './connection-model'
import { throughOf } from './relayed-systems'

export const PUBLISHING_FLAG = 'specs.publishing'

export type PublishForm = ConnectionForm & { kind: PublishTargetKind }

/** A space of a Confluence Data Center that a relay in the customer's network publishes to. The relay's file has the address, the space and the token. */
export const isRelayedSpace = (form: Pick<ConnectionForm, 'kind' | 'reach'>): boolean => form.kind === 'confluence_datacenter' && form.reach === 'relay'

/** Why each right is needed, in one sentence. */
const RIGHT_WORDS: Readonly<Record<(typeof PUBLISH_TARGET_RIGHTS)[PublishTargetKind][number], string>> = {
  'read:space:confluence': 'web.settings.publishing.right.spaces',
  'read:page:confluence': 'web.settings.publishing.right.readPages',
  'write:page:confluence': 'web.settings.publishing.right.writePages',
  'read:content-details:confluence': 'web.settings.publishing.right.details',
  'write:attachment:confluence': 'web.settings.publishing.right.attachments',
  'Sites.Selected': 'web.settings.publishing.right.sitesSelected',
}
/** The same for what it may do in the place itself. */
const PLACE_RIGHTS: Readonly<Record<PublishTargetKind, ReadonlyArray<readonly [string, string]>>> = {
  confluence_cloud: [['View, Add pages, Add attachments', 'web.settings.publishing.right.inSpace']],
  confluence_datacenter: [['View, Add pages, Add attachments', 'web.settings.publishing.right.inSpace']],
  sharepoint: [['write', 'web.settings.publishing.right.inSite']],
}
export const rightsOf = (kind: PublishTargetKind): Array<readonly [string, string]> => [...PUBLISH_TARGET_RIGHTS[kind].map((right) => [right, RIGHT_WORDS[right]] as const), ...PLACE_RIGHTS[kind]]

/** The label and the hint of the field with the place. */
export const placeWords = (kind: PublishTargetKind): { label: string; hint: string } =>
  kind === 'sharepoint'
    ? { label: 'web.settings.publishing.form.folder', hint: 'web.settings.publishing.form.folderHint' }
    : { label: 'web.settings.publishing.form.space', hint: 'web.settings.publishing.form.spaceHint' }

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  place_read_only: 'web.settings.publishing.problem.readOnly',
  too_many_places: 'web.settings.publishing.problem.tooManyPlaces',
  places_closed: 'web.settings.publishing.problem.placeClosed',
  rights_missing: 'web.settings.publishing.problem.rightsMissing',
}
/** The same of a space that a relay publishes to: what is wrong is mended in the relay's file, or in Confluence. */
const RELAYED_KEYS: Readonly<Record<string, string>> = {
  relay_unpaired: 'web.settings.publishing.relay.problem.removed',
  not_on_relay: 'web.settings.publishing.relay.problem.notNamed',
  space_not_listed: 'web.settings.publishing.relay.problem.closed',
  places_closed: 'web.settings.publishing.relay.problem.closed',
  place_read_only: 'web.settings.publishing.relay.problem.readOnly',
  address_invalid: 'web.settings.publishing.relay.problem.sentOn',
  address_unknown: 'web.settings.connections.relay.problem.addressUnknown',
  credential_refused: 'web.settings.connections.relay.problem.refused',
  unreachable: 'web.settings.connections.relay.problem.unreachable',
}
export const relayedSpaceProblem = (reason: string | null): string => (reason && Object.hasOwn(RELAYED_KEYS, reason) ? RELAYED_KEYS[reason]! : problemKey(reason, 'relay'))

/** The words for a reason of the server (`PUBLISH_TARGET_PROBLEMS`). `places`: where else the credential could write. `throughRelay`: of a space that a relay publishes to. */
export function publishProblem(reason: string | null, places: readonly string[] = [], throughRelay = false): { key: string; values?: Record<string, string> } {
  if (throughRelay) return { key: relayedSpaceProblem(reason) }
  if (reason === 'writes_elsewhere') return places.length > 0 ? { key: 'web.settings.publishing.problem.writesElsewhereNamed', values: { places: places.join(', ') } } : { key: 'web.settings.publishing.problem.writesElsewhere' }
  return { key: reason && Object.hasOwn(PROBLEM_KEYS, reason) ? PROBLEM_KEYS[reason]! : problemKey(reason) }
}

/** What is wrong with a new place before it is sent. */
export function addProblems(form: PublishForm, taken: readonly string[], now: Date): FormProblems {
  const wrong = nameProblem(form.name, taken)
  const name = wrong ? { name: wrong.key === 'web.settings.connections.form.nameTaken' ? { key: 'web.settings.publishing.form.nameTaken' } : wrong } : {}
  if (isRelayedSpace(form)) return { ...name, ...(form.server ? {} : { server: { key: 'web.settings.publishing.relay.serverMissing' } }) }
  const { places: _, name: __, ...rest } = connectProblems(form, taken, now)
  const place = form.places.trim()
  return {
    ...name,
    ...rest,
    ...(place && place.length <= PUBLISHING_LIMITS.placeChars ? {} : { places: { key: place ? 'web.settings.publishing.form.placeLong' : 'web.settings.publishing.form.placeMissing' } }),
  }
}

/** The request of a new place: the credential and the address are a connection's. */
export function addBody(form: PublishForm): PublishTargetCreateBody {
  if (form.kind === 'confluence_datacenter' && isRelayedSpace(form)) return { kind: form.kind, name: form.name.trim(), relay: throughOf(form.server) }
  const { places: _, ...body } = createBody(form, false) as Extract<ReturnType<typeof createBody>, { places: string[] }>
  return { ...body, place: form.places.trim() } as PublishTargetCreateBody
}
export const newCredentialBody = (form: PublishForm): PublishTargetCredentialBody => credentialBody(form, false) as PublishTargetCredentialBody

export interface PublishProblem extends SettingsProblem {
  fieldProblems?: FormProblems
}

/** The form's field for a path of a 400. */
function fieldOf(path: string, form: Pick<ConnectionForm, 'kind' | 'proof'>): ConnectionField | null {
  const at = path.replace(/^body\./, '')
  if (at === 'credentialExpiresAt') return 'ends'
  if (at === 'credential.certificate') return 'certificate'
  if (at === 'credential.privateKey') return 'privateKey'
  if (at.startsWith('credential')) return credentialField(form)
  if (at === 'place') return 'places'
  if (at === 'relay' || at.startsWith('relay.')) return 'server'
  return at === 'name' || at === 'tenant' || at === 'clientId' || at === 'address' ? at : null
}

const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '').slice(0, 20) : [])

/** The words for a refused call; the ones about a field go under it. */
export function targetProblem(error: unknown, form?: Pick<ConnectionForm, 'kind' | 'proof' | 'reach'>): PublishProblem {
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'web.settings.invalid', fieldProblems: { name: { key: 'web.settings.publishing.form.nameTaken' } } }
  if (code === 'limit_reached') return { key: 'web.settings.publishing.limitReached', values: { max: PUBLISHING_LIMITS.targetsPerOrg } }
  const details = (error as { details?: unknown } | null)?.details
  if (code === 'feature_disabled') return { key: (details as { flag?: unknown } | null)?.flag === 'specs.knowledge_relay' ? 'web.settings.connections.relay.off' : 'web.settings.publishing.off' }
  if (code === 'validation_failed' && Array.isArray(details) && form) {
    const fieldProblems: FormProblems = {}
    for (const issue of details as Array<{ path?: unknown; reason?: unknown; rights?: unknown; places?: unknown }>) {
      const field = typeof issue?.path === 'string' ? fieldOf(issue.path, form) : null
      if (!field || fieldProblems[field]) continue
      const reason = typeof issue.reason === 'string' ? issue.reason : null
      const rights = words(issue.rights)
      const folder = form.kind === 'sharepoint'
      if (reason === 'place_invalid') fieldProblems[field] = { key: folder ? 'web.settings.publishing.form.folderInvalid' : 'web.settings.publishing.form.spaceInvalid' }
      else if (reason === 'places_closed' && field === 'places') fieldProblems[field] = { key: folder ? 'web.settings.publishing.form.folderClosed' : 'web.settings.publishing.form.spaceClosed' }
      else if (reason === 'rights_missing' && rights.length > 0) fieldProblems[field] = { key: 'web.settings.connections.problem.rightsMissingNamed', values: { rights: rights.join(', ') } }
      else fieldProblems[field] = reason ? publishProblem(reason, words(issue.places), isRelayedSpace(form)) : { key: 'web.settings.connections.form.refused' }
    }
    if (Object.keys(fieldProblems).length > 0) return { key: 'web.settings.invalid', fieldProblems }
  }
  return settingsProblem(error)
}

/** What a place's own app and sign-in are, for the form that replaces the credential. */
export const formOf = (target: Pick<PublishTarget, 'kind' | 'clientId' | 'credential'>, empty: ConnectionForm): PublishForm => ({
  ...empty, kind: target.kind, clientId: target.clientId ?? '', proof: target.credential === 'certificate' ? 'certificate' : 'secret',
})
