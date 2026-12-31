/**
 * The app file that an administrator gives to Teams, so that people find the bot there (CHN-2): a ZIP file with a description of the app and its two
 * pictures. https://learn.microsoft.com/en-us/microsoft-365/extensibility/schema/ (version 1.31, read on 28 December 2026)
 */
import { crc32, deflateSync } from 'node:zlib'
import { zipSync } from 'fflate'

/** The version of Microsoft's description of such a file. */
export const VERSION = '1.31'
export const SCHEMAS = `https://developer.microsoft.com/en-us/json-schemas/teams/v${VERSION}`
const SCOPES = ['personal', 'groupChat', 'team']
/**
 * From then on Teams takes this permission, which a bot needs for files from March 2027 on. "If your manifest includes either permission" earlier,
 * "users can't install your app": https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4 (read on 28 December 2026)
 */
const FILES_FROM = new Date('2027-01-15')
const FILES = { name: 'File.ReadWriteSelected.User', type: 'Application' }
export const rightsForFiles = (at: Date): readonly { name: string; type: string }[] => (at >= FILES_FROM ? [FILES] : [])
/** Teams takes a file only when its version is higher than the one before. */
export const versionAt = (at: Date): string => `1.${at.toISOString().slice(0, 10).replaceAll('-', '')}.${at.getUTCHours() * 60 + at.getUTCMinutes()}`

export interface AppFile {
  appId: string
  /** As people see the bot in Teams, and whose it is. */
  name: string
  company: string
  /** `#1f6feb` */
  colour: string
  /** Where this Runtime is reached. Its page is the page of the app. */
  address: string
  /** People who are signed in to Teams need no link. */
  knowsPeople: boolean
  at: Date
}

const TEXTS = {
  en: { short: 'Ask the AI agents of your company', full: (company: string) => `Ask the agents of ${company} in a chat, in a group or in a channel. An answer is written by an AI agent and names its sources. What is for you alone comes to you alone. Each agent sees only what you may see.`, stop: 'Ends the answer that is being written', anew: 'The next question has nothing to do with the ones before' },
  de: { short: 'Fragen Sie die KI-Agenten Ihrer Firma', full: (company: string) => `Fragen Sie die Agenten von ${company} in einem Chat, in einer Gruppe oder in einem Kanal. Eine Antwort schreibt ein KI-Agent, und er nennt seine Quellen. Was nur für Sie ist, kommt nur zu Ihnen. Jeder Agent sieht nur, was Sie sehen dürfen.`, stop: 'Beendet die Antwort, die gerade geschrieben wird', anew: 'Die nächste Frage hat mit den bisherigen nichts zu tun' },
}

/** A letter is not cut in two. */
const atMost = (text: string, most: number): string => {
  let [cut, length] = ['', 0]
  for (const letter of text) if ((length += letter.length) <= most) cut += letter
  return cut.trim()
}

export function manifestOf({ appId, name, company, colour, address, knowsPeople, at }: AppFile): object {
  const { en } = TEXTS
  const files = rightsForFiles(at)
  return {
    $schema: `${SCHEMAS}/MicrosoftTeams.schema.json`, manifestVersion: VERSION, version: versionAt(at), id: appId.toLowerCase(),
    developer: { name: atMost(company, 32), websiteUrl: address, privacyUrl: address, termsOfUseUrl: address },
    name: { short: atMost(name, 30), full: atMost(name, 100) },
    description: { short: en.short, full: en.full(company) },
    icons: { color: 'color.png', outline: 'outline.png' }, accentColor: colour,
    localizationInfo: { defaultLanguageTag: 'en', additionalLanguages: [{ languageTag: 'de', file: 'de.json' }] },
    defaultInstallScope: 'personal', defaultGroupCapability: { team: 'bot', groupchat: 'bot' },
    // whether the bot answers in a channel is a setting here, and needs no other file
    bots: [{ botId: appId.toLowerCase(), scopes: SCOPES, supportsFiles: true, isNotificationOnly: false, commandLists: [{ scopes: SCOPES, commands: [{ title: 'stop', description: en.stop }, { title: 'new conversation', description: en.anew }] }] }],
    validDomains: [new URL(address).host],
    ...((knowsPeople || files.length > 0) && { webApplicationInfo: { id: appId.toLowerCase(), ...(knowsPeople && { resource: `api://botid-${appId.toLowerCase()}` }) } }),
    ...(files.length > 0 && { authorization: { permissions: { resourceSpecific: files } } }),
  }
}

export function appFile(app: AppFile): Uint8Array {
  const { de } = TEXTS
  const texts = { $schema: `${SCHEMAS}/MicrosoftTeams.Localization.schema.json`, 'name.short': atMost(app.name, 30), 'name.full': atMost(app.name, 100), 'description.short': de.short, 'description.full': de.full(app.company), 'bots[0].commandLists[0].commands[0].description': de.stop, 'bots[0].commandLists[0].commands[1].title': 'neues Gespräch', 'bots[0].commandLists[0].commands[1].description': de.anew }
  return appZip({ 'manifest.json': manifestOf(app), 'de.json': texts }, app)
}

/** The ZIP file: the descriptions, and the two pictures that the first of them names, `color.png` and `outline.png`. */
export function appZip(descriptions: Readonly<Record<string, object>>, { colour, at }: Pick<AppFile, 'colour' | 'at'>): Uint8Array {
  const ink = [255, 255, 255] as const
  return zipSync({
    ...Object.fromEntries(Object.entries(descriptions).map(([name, value]) => [name, new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`)])),
    // "a solid background and a symbol in its middle", and "white on a transparent background"
    'color.png': picture(192, 0.5, ink, [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16))), 'outline.png': picture(32, 0.88, ink, null),
  }, { mtime: at })
}

// ── the pictures ─────────────────────────────────────────────────────────────

/** A speech bubble with three dots, in a square from 0 to 1. */
function isInk(x: number, y: number): boolean {
  const [right, bottom] = [Math.abs(x - 0.5) - 0.32, Math.abs(y - 0.42) - 0.22]
  const isBubble = Math.hypot(Math.max(right, 0), Math.max(bottom, 0)) <= 0.18
  const isTail = y >= 0.78 && y <= 1 && x >= 0.24 && x <= 0.24 + (1 - y) * 1.1
  const isDot = [0.28, 0.5, 0.72].some((at) => Math.hypot(x - at, y - 0.42) <= 0.07)
  return (isBubble || isTail) && !isDot
}

/** `share`: how much of the side the sign takes. Without a colour behind it, the ground is transparent. */
function picture(size: number, share: number, ink: readonly number[], ground: readonly number[] | null): Uint8Array {
  const FINE = 4
  const rows = Buffer.alloc(size * (1 + size * 4))
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let covered = 0
      for (let i = 0; i < FINE * FINE; i++) {
        const [u, v] = [(x + ((i % FINE) + 0.5) / FINE) / size, (y + (Math.floor(i / FINE) + 0.5) / FINE) / size].map((at) => (at - 0.5) / share + 0.5) as [number, number]
        if (isInk(u, v)) covered += 1 / (FINE * FINE)
      }
      const at = y * (1 + size * 4) + 1 + x * 4
      for (const i of [0, 1, 2]) rows[at + i] = Math.round(ground === null ? ink[i]! : ink[i]! * covered + ground[i]! * (1 - covered))
      rows[at + 3] = ground === null ? Math.round(covered * 255) : 255
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  // eight bits for each of red, green, blue and how much of it is seen
  head.set([8, 6], 8)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

function chunk(name: string, bytes: Buffer): Buffer {
  const [length, sum, body] = [Buffer.alloc(4), Buffer.alloc(4), Buffer.concat([Buffer.from(name, 'latin1'), bytes])]
  length.writeUInt32BE(bytes.length)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, sum])
}
