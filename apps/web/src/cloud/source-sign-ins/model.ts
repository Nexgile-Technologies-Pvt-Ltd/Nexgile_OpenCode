/**
 * CTL-7: sources in which people sign in with their own account (docs/cloud/personal-sign-ins.md): what the account, the card of a chat and the page of
 * a source ask the platform for, and the words for what it refuses.
 */
import type { MySource, PlatformClient } from '@nexgile/platform-client'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'
import { reasonOf } from '../../shell/errors'

export type SourcesClient = Pick<PlatformClient, 'call'>

/** A source, as far as signing in to it needs it. */
export interface SignInPlace {
  orgId: string
  id: string
  name: string
}
export const placeOf = (source: MySource): SignInPlace => ({ orgId: source.org.id, id: source.id, name: source.name })

const paramsOf = ({ orgId, id }: SignInPlace) => ({ params: { orgId, sourceId: id } })

/** The address where they sign in. */
export async function askForPage(client: SourcesClient, place: SignInPlace): Promise<{ url: string }> {
  const begun = await client.call('me.sourceSignIns.begin', { ...paramsOf(place), body: {} })
  if (!('url' in begun)) throw new Error('This source has no page to sign in')
  return begun
}
/** Answers once the source took the key. */
export const signInWithKey = async (client: SourcesClient, place: SignInPlace, key: Record<string, string>): Promise<void> => {
  await client.call('me.sourceSignIns.begin', { ...paramsOf(place), body: { key } })
}
export const signOut = async (client: SourcesClient, place: SignInPlace): Promise<void> => {
  await client.call('me.sourceSignIns.end', paramsOf(place))
}

/** The parts of a key that are not in the words of the source, but in ours. */
const PART_KEYS: Record<string, string> = { key: 'web.ownSignIns.key.key', 'user name': 'web.ownSignIns.key.userName', password: 'web.ownSignIns.key.password' }
export const partLabel = (part: string, t: (key: string) => string): string => (Object.hasOwn(PART_KEYS, part) ? t(PART_KEYS[part]!) : part)
/** What is no secret can be read while somebody types it. */
export const isSecretPart = (part: string): boolean => part !== 'user name'

const PROBLEMS: Record<string, string> = {
  source_away: 'web.ownSignIns.problem.away',
  unreachable: 'web.ownSignIns.problem.away',
  address_unknown: 'web.ownSignIns.problem.away',
  changed_meanwhile: 'web.ownSignIns.problem.changed',
  no_workspace: 'web.ownSignIns.problem.noWorkspace',
  too_many: 'web.ownSignIns.problem.tooMany',
  refused: 'web.ownSignIns.problem.keyRefused',
  characters: 'web.ownSignIns.problem.keyCharacters',
  client_needed: 'web.ownSignIns.problem.clientNeeded',
  client_refused: 'web.ownSignIns.problem.clientRefused',
  sign_in_unknown: 'web.ownSignIns.problem.signInUnknown',
  address_invalid: 'web.ownSignIns.problem.addressInvalid',
}

/** Why, in the details of a refusal or beside the field that it names. */
export function whyOf(error: unknown): string | undefined {
  const { details } = (error ?? {}) as { details?: unknown }
  if (!Array.isArray(details)) return reasonOf(error)
  return details.map((one: { reason?: unknown } | null) => one?.reason).find((one): one is string => typeof one === 'string')
}

/** The words of a refusal of these routes; else those of the settings. */
export function sourceProblem(error: unknown): SettingsProblem {
  const why = whyOf(error)
  return why && Object.hasOwn(PROBLEMS, why) ? { key: PROBLEMS[why]! } : settingsProblem(error)
}
