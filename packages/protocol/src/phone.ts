/**
 * Phones for the apps that a cloud workspace builds (MCH-8, #2333): the runner starts an emulator (`apps/cloud-runner/src/phone/`), and the Phone panel
 * beside the Browser and the Screen panel shows it. Its picture and a person's touches go as those of the screen (`screen.ts`). Browser-safe.
 */
import type { ScreenHolder, ScreenSize, ScreenTakeoverAction } from './screen'

/** The switch: the panel, the page of the licence and the `phone_tool` of the agents. */
export const PHONE_FEATURE = 'cloud.phone_emulator'

/** The systems that an Android phone can have, newest first. */
export const ANDROID_SYSTEMS = {
  'android-15': { name: 'Android 15', api: 35 },
  'android-11': { name: 'Android 11', api: 30 },
} as const
export type AndroidSystem = keyof typeof ANDROID_SYSTEMS
export const USUAL_PHONE: AndroidSystem = 'android-15'
export const isAndroid = (system: PhoneSystem): system is AndroidSystem => Object.hasOwn(ANDROID_SYSTEMS, system)
/** And an iPhone, on a Mac of the organisation (MCH-11): Xcode's simulator, with the newest iOS that it has there. */
export const PHONE_SYSTEMS = { ...ANDROID_SYSTEMS, iphone: { name: 'iPhone' } } as const
export type PhoneSystem = keyof typeof PHONE_SYSTEMS

export const PHONE_LIMITS = {
  /** At once in one workspace. */
  phones: 2,
  /** The memory that the workspace needs at least, in MB: size `large` has 8192. */
  memoryMb: 6000,
  /** What must be free of it before a phone starts. */
  freeMb: 3200,
  /** Nobody looked at it or used it for this long: it ends. Its apps and what they keep are there again at its next start. */
  unusedMs: 10 * 60_000,
  /** Of a place on the map. */
  latitude: 90,
  longitude: 180,
} as const

/** The languages that the panel offers; an agent may take any that Android knows. */
export const PHONE_LANGUAGES = ['en-US', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'pt-BR', 'pl-PL', 'tr-TR', 'ja-JP', 'zh-CN', 'ar-EG'] as const

/**
 * - `off`: switched off, or this workspace's runner has none.
 * - `not-here`: the machine of the workspace cannot run one; `reason` says why.
 * - `too-small`: the workspace has less memory than a phone and a build need.
 * - `licence`: nobody of the organisation has accepted the licence of the Android tools yet.
 * - `ready`: a phone can start.
 */
export type PhonesStatus = 'off' | 'not-here' | 'too-small' | 'licence' | 'ready'

export type PhoneEnd = 'unused' | 'stopped' | 'failed' | 'hung'

export interface PhoneState {
  /** `phone-1` or `phone-2`. */
  id: string
  system: PhoneSystem
  /** `fetching`: the Android tools are on their way into this workspace, `percent` of them. */
  status: 'fetching' | 'starting' | 'running'
  percent?: number
  /** How it is held now. */
  size: ScreenSize
  isTurned: boolean
  isDark: boolean
  hasNetwork: boolean
  language: string
  /** The app in front, by its package's name. */
  app?: string
  /** What it takes of the workspace's memory, in bytes, while it runs. */
  memoryBytes?: number
  /** The member who drives it. Without one the agent may. */
  holder?: ScreenHolder
  /** The chat whose agent uses it now. */
  agentSessionId?: string
  /** What was installed on it last, by the package's name; how long that took is known of what the agent installed. */
  installed?: { app: string; seconds?: number }
  /** The steps of the agent since then, and how many of them did what they were to do. */
  walk?: { steps: number; right: number }
}

export interface PhonesState {
  status: PhonesStatus
  /** Which ones there are here, the usual one first; absent: those with Android. */
  systems?: PhoneSystem[]
  /** Why there is none, in words, with `not-here`. */
  reason?: string
  phones: PhoneState[]
  /** Why the last one ended, until one starts again. */
  ended?: { how: PhoneEnd; reason?: string }
}

/** What a person does beside touching it, and an agent too. */
export type PhoneAction =
  | { do: 'back' | 'home' | 'recents' | 'turn' }
  | { do: 'network' | 'dark'; on: boolean }
  | { do: 'language'; language: string }
  | { do: 'place'; latitude: number; longitude: number }

export type PhoneTakeoverAction = ScreenTakeoverAction

export const isPhoneSystem = (value: unknown): value is PhoneSystem => typeof value === 'string' && Object.hasOwn(PHONE_SYSTEMS, value)

const isWithin = (value: unknown, limit: number): value is number => typeof value === 'number' && Math.abs(value) <= limit

/** A language as Android names it: `de-DE`, `zh-CN`, `fil`, `sr-Latn-RS`. */
const LANGUAGE = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|\d{3}))?$/

/** The action, or null when it is none. */
export function phoneAction(value: unknown): PhoneAction | null {
  const given = (value ?? {}) as Partial<Record<string, unknown>>
  switch (given.do) {
    case 'back': case 'home': case 'recents': case 'turn':
      return { do: given.do }
    case 'network': case 'dark':
      return typeof given.on === 'boolean' ? { do: given.do, on: given.on } : null
    case 'language':
      return typeof given.language === 'string' && given.language.length <= 12 && LANGUAGE.test(given.language) ? { do: 'language', language: given.language } : null
    case 'place':
      return isWithin(given.latitude, PHONE_LIMITS.latitude) && isWithin(given.longitude, PHONE_LIMITS.longitude) ? { do: 'place', latitude: given.latitude, longitude: given.longitude } : null
    default:
      return null
  }
}

/** What the runner answers in words (the web app shows them as they are). */
export const PHONE_MESSAGES = {
  off: 'Phones are switched off for this workspace right now.',
  tooSmall: 'A phone needs a workspace of size large or larger.',
  licence: 'Nobody has accepted the licence of the Android tools yet. An owner or admin of the organisation does it once, under Settings, Workspaces.',
  gone: 'This phone is not running.',
  failed: 'The phone could not be started.',
  tooMany: 'Two phones run already. End one of them first.',
} as const
