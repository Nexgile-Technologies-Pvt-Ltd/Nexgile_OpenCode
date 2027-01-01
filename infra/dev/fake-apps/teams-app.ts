/**
 * The file of an app of Teams (a ZIP with `manifest.json` and two pictures), as the made-up Teams takes it (DOR-6): what of it decides
 * how a bot is reached.
 *
 * - https://learn.microsoft.com/en-us/microsoftteams/platform/resources/schema/manifest-schema
 * - https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload
 * - https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/grant-resource-specific-consent
 */
import { unzipSync } from 'fflate'
import { BadCommand, isRecord } from './core.ts'

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** "Teams supports a maximum of 16 RSC permissions declarations per agent or app": https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/grant-resource-specific-consent */
const MOST_PERMISSIONS = 16
/** The rights that an app has in one team, and those in one chat: https://learn.microsoft.com/en-us/graph/permissions-reference#resource-specific-consent-rsc-permissions */
const OF_TEAM = /\.Group$/
const OF_CHAT = /\.Chat$/

export interface TeamsApp {
  id: string
  version: string
  name: string
  /** The bot takes files in the chat with one person. */
  files: boolean
  /** The bot takes messages that only it sees. */
  targeted: boolean
  /** Where a team, a group chat and one person can have it. */
  scopes: string[]
  /** What stands in the menu of a message. */
  actions: { id: string; title: string; fetches: boolean }[]
  /** What a bot hears of `/`. */
  commands: { title: string; triggers: string[]; scopes: string[] }[]
  /** Rights in one team or one chat, which whoever adds the app agrees to. */
  permissions: { team: string[]; chat: string[] }
  /** It can be added to a private or a shared channel. */
  channels: boolean
}

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : [])
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(v => typeof v === 'string') : [])
const higher = (one: string, other: string): boolean => {
  const [a, b] = [one, other].map(v => v.split(/[.-]/).map(Number)) as [number[], number[]]
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  return false
}

/** What Teams says to a file when somebody uploads it. `before`: the one that is there. */
export function readTeamsApp(bytes: Uint8Array, botId: string, before: TeamsApp | null): TeamsApp {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new BadCommand('the file of the app is a ZIP')
  }
  const text = files['manifest.json']
  if (!text) throw new BadCommand('manifest.json is missing in the ZIP: it stands at the top, not in a folder')
  let manifest: unknown
  try {
    manifest = JSON.parse(new TextDecoder().decode(text))
  } catch {
    throw new BadCommand('manifest.json is no JSON')
  }
  if (!isRecord(manifest)) throw new BadCommand('manifest.json is an object')
  const { id, version, name, icons, bots, composeExtensions, authorization, webApplicationInfo } = manifest
  if (typeof id !== 'string' || !GUID.test(id)) throw new BadCommand('id of the manifest is a GUID')
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version)) throw new BadCommand('version of the manifest is a text such as "1.0.0"')
  if (!isRecord(name) || typeof name.short !== 'string' || name.short === '' || name.short.length > 30) throw new BadCommand('name.short has 1 to 30 characters')
  if (!isRecord(icons) || [icons.color, icons.outline].some(i => typeof i !== 'string' || !files[i])) throw new BadCommand('the two pictures that icons names are in the ZIP')
  const [bot] = records(bots)
  if (!bot || String(bot.botId).toLowerCase() !== botId) throw new BadCommand('bots[0].botId is the id of the bot that is registered')
  const [extension] = records(composeExtensions)
  if (extension && String(extension.botId).toLowerCase() !== botId) throw new BadCommand('composeExtensions[0].botId is the id of the bot that is registered')
  const rights = records(isRecord(authorization) && isRecord(authorization.permissions) ? authorization.permissions.resourceSpecific : [])
  if (rights.length > MOST_PERMISSIONS) throw new BadCommand(`an app asks for at most ${MOST_PERMISSIONS} rights in a team or a chat`)
  if (rights.some(r => typeof r.name !== 'string' || !['Application', 'Delegated'].includes(String(r.type)))) throw new BadCommand('a right has a name, and the type Application or Delegated')
  // "webApplicationInfo.id: Your Microsoft Entra app ID": without it nobody can be given the rights
  if (rights.length > 0 && (!isRecord(webApplicationInfo) || String(webApplicationInfo.id).toLowerCase() !== botId)) throw new BadCommand('webApplicationInfo.id is the id of the app at Microsoft Entra: rights in a team are given to that one')
  if (before && before.id === id.toLowerCase() && !higher(version, before.version)) throw new BadCommand(`this app is there already with the version ${before.version}: a newer file has a higher version`)
  const own = rights.filter(r => r.type === 'Application').map(r => String(r.name))
  return {
    id: id.toLowerCase(), version, name: name.short, files: bot.supportsFiles === true, targeted: bot.supportsTargetedMessages === true, scopes: texts(bot.scopes),
    actions: records(extension?.commands).filter(c => c.type === 'action' && texts(c.context).includes('message')).map(c => ({ id: String(c.id), title: String(c.title), fetches: c.fetchTask === true })),
    commands: records(bot.commandLists).flatMap(list => records(list.commands).map(c => ({ title: String(c.title), triggers: list.triggers === undefined ? ['mention'] : texts(list.triggers), scopes: texts(list.scopes) }))),
    permissions: { team: own.filter(r => OF_TEAM.test(r)), chat: own.filter(r => OF_CHAT.test(r)) },
    channels: manifest.supportsChannelFeatures === 'tier1',
  }
}
