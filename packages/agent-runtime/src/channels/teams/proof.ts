/**
 * Whether a message comes from Microsoft Teams, and who somebody is of whom Teams says that they have signed in (CHN-2). Both are tokens that
 * Microsoft signs, with keys that it publishes:
 *
 * - The Bot Connector sends each message with one: https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication
 *   (read on 28 December 2026). It is signed with a key that is good for Teams (`endorsements`), for this bot (`aud`), it holds now, with five
 *   minutes to spare, and it names the address to which the answer goes (`serviceurl`).
 * - Microsoft Entra gives one to the program of a person who is signed in there:
 *   https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview
 */
import { bearerIn, KeysNotRead, readToken, SigningKeys } from '../../http/signing-keys.ts'
import { ChannelProblem, type Proof } from '../channel.ts'

export { SigningKeys }

const BOT_ISSUER = 'https://api.botframework.com'
/** What Teams is called among what a key is good for. */
const TEAMS = 'msteams'

const sameAddress = (a: string, b: string): boolean => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase()

/** As `readToken`, for a channel. */
const read = (...asked: Parameters<typeof readToken>): ReturnType<typeof readToken> =>
  readToken(...asked).catch((error: unknown) => {
    throw error instanceof KeysNotRead ? new ChannelProblem('away', error.word) : error
  })

/** Whether Microsoft sent this message, for this bot. Throws a `ChannelProblem` while nobody can say it, because the keys cannot be read. */
export async function checkMessage({ authorization, serviceUrl }: { authorization: string | null; serviceUrl: string }, appId: string, keys: SigningKeys, now: Date): Promise<Proof> {
  const token = bearerIn(authorization)
  if (token === null) return 'wrong'
  const found = await read(token, keys, now, appId, () => BOT_ISSUER)
  if (found === null || found === 'old') return found ?? 'wrong'
  const { said, key } = found
  // Microsoft's own libraries read it in small letters, and its documentation writes `serviceUrl`
  const claimed = said.serviceurl ?? said.serviceUrl
  const isForTeams = Array.isArray(key.endorsements) && key.endorsements.includes(TEAMS)
  return isForTeams && typeof claimed === 'string' && sameAddress(claimed, serviceUrl) ? 'right' : 'wrong'
}

/** The number of a person in the directory of the company, `<tenant>/<object>`. Null: this token does not say it for this bot. */
export async function whoSignedIn(token: string, { appId, tenant, keys, now }: { appId: string; tenant: string; keys: SigningKeys; now: Date }): Promise<string | null> {
  // a token of the older form has the address of the app in place of its number, and another issuer
  const found = await read(token, keys, now, [appId, `api://botid-${appId}`], (own) => [own, `https://sts.windows.net/${tenant}/`])
  if (found === null || found === 'old') return null
  const { tid, oid } = found.said
  return tid === tenant && typeof oid === 'string' && oid !== '' ? directoryIdOf(tenant, oid) : null
}

export const directoryIdOf = (tenant: string, object: string): string => `${tenant.toLowerCase()}/${object.toLowerCase()}`
