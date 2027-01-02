/**
 * The page of own machines (MCH-9, docs/cloud/own-machines.md), apart from React so that it can be tested alone: the commands that pair a machine, what the
 * table says of each one, what an administrator should look at, and the words of a refusal.
 */
import { readyCards, type Machine, type MachineConsent, type MachineFacts, type MachineKeyInfo, type MachineList, type MachineLoad } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { formatRelative, lowerCase, numberFormat } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { formatShortDateTime } from '../format'
import { formatBytes, formatDuration } from '../usage-format'
import { holdsWords } from '../../shell/find-words'

/** The machine that the address names. */
export const SHOW_MACHINE = 'machine'

/** How often the page reads again: while a machine is on its way in, what it says of itself comes every few seconds. */
export const ACTIVE_REFRESH_MS = 3_000
export const IDLE_REFRESH_MS = 20_000

/** Longer lists have a search. */
export const SEARCH_FROM = 9

type Said = { key: string; values?: Record<string, string | number> }

// ---- pairing ----

/** Where a program connects when its command names no other address (`DEFAULT_SERVER` in apps/own-machine/src/main.ts; a test keeps them equal). */
export const DEFAULT_SERVER = 'https://app.nexgileaidynamics.com'

export const PAIR_WAYS = ['linux', 'windows', 'macos', 'container'] as const
export type PairWay = (typeof PAIR_WAYS)[number]
export const PAIR_WAY_KEYS: Readonly<Record<PairWay, string>> = { linux: 'web.settings.machines.pair.linux', windows: 'web.settings.machines.system.windows', macos: 'web.settings.machines.system.macos', container: 'web.settings.machines.pair.container' }

/** What stands under the commands. */
export const PAIR_HINT_KEYS: Readonly<Record<PairWay, string>> = { linux: 'web.settings.machines.pair.proxy', windows: 'web.settings.machines.pair.asAdministrator', macos: 'web.settings.machines.pair.macos', container: 'web.settings.machines.pair.asRoot' }
/** MCH-11: a workspace runs there without a container. */
export const isWithoutContainer = (way: PairWay): boolean => way === 'windows' || way === 'macos'

/**
 * What an administrator runs on the machine. `newestVersion` null: this installation has no program to fetch, so it is there already or comes another way.
 * `uname -m` is the machine's word for its processor, and the platform knows both. `origin` is that of this page, so it holds nothing that a shell reads.
 */
export function pairCommands(of: { way: PairWay; origin: string; key: string; newestVersion: string | null }): string[] {
  const { way, origin, key, newestVersion } = of
  if (way === 'container') {
    return [
      'install -d /etc/nexgile-machine && install -d -m 700 -o 10001 -g 10001 /var/lib/nexgile-machine',
      `[ -f /etc/nexgile-machine/settings.json ] || echo '{ "server": "${origin}" }' > /etc/nexgile-machine/settings.json`,
      'docker run -d --name nexgile-machine --restart unless-stopped --network host \\',
      '  --group-add "$(stat -c %g /var/run/docker.sock)" -v /var/run/docker.sock:/var/run/docker.sock \\',
      '  -v /var/lib/nexgile-machine:/var/lib/nexgile-machine -v /etc/nexgile-machine:/etc/nexgile-machine:ro \\',
      `  nexgile/machine:${newestVersion ?? 'latest'}`,
      `docker exec nexgile-machine nexgile-machine pair ${key}`,
    ]
  }
  const server = origin === DEFAULT_SERVER ? '' : ` --server ${origin}`
  const programs = `${origin}/api/v1/machines/programs/nexgile-machine`
  if (way === 'windows') {
    return [...(newestVersion === null ? [] : [`Invoke-WebRequest "${programs}-windows-x86_64.exe" -OutFile nexgile-machine.exe`]), `.\\nexgile-machine.exe pair ${key}${server}`]
  }
  return [
    ...(newestVersion === null ? [] : [`curl -fsSLo nexgile-machine "${programs}-${way}-$(uname -m)"`, 'chmod +x nexgile-machine']),
    `sudo ./nexgile-machine pair ${key}${server}`,
  ]
}

/** Whole minutes that a key still works, the last one counted as one; 0: it ended. */
export function minutesLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000))
}

/** The machine that used the key. */
export function pairedWith(list: Pick<MachineList, 'items' | 'pairings'>, keyId: string): Machine | null {
  const pairing = list.pairings.find((p) => p.keyId === keyId)
  return (pairing && list.items.find((m) => m.id === pairing.machineId)) ?? null
}

/** The keys that somebody made and nobody used, without the one that stands in the card. */
export const waitingKeys = (list: Pick<MachineList, 'keys'>, shownId: string | null): MachineKeyInfo[] => list.keys.filter((k) => k.id !== shownId)

// ---- what a machine has ----

const unit = (value: number, name: string, locale: string, digits = 0): string => numberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
const MIB = 1024 * 1024
/** As the program writes it on the machine: "128 GB". A machine never has quite the memory that is written on it. */
export const memoryText = (mib: number, locale: string): string => (mib >= 1024 ? unit(Math.round(mib / 1024), 'gigabyte', locale) : formatBytes(mib * MIB, locale))
export const diskText = (gib: number, locale: string): string => (gib >= 1000 ? unit(gib / 1024, 'terabyte', locale, 1) : unit(gib, 'gigabyte', locale))

/** "32 processors, 128 GB, 2 TB, 1 graphics card". */
export function hardwareText(facts: MachineFacts, t: TFunction, locale: string): string {
  return [
    t('web.settings.machines.processors', { count: facts.processors }),
    memoryText(facts.memoryMiB, locale),
    diskText(facts.diskGiB, locale),
    ...(facts.graphicsCards.length > 0 ? [t('web.settings.machines.graphicsCards', { count: facts.graphicsCards.length })] : []),
  ].join(', ')
}

/** Beside the name: "48 GB card", of several the largest. One that no workspace gets says why on the machine's page and does not count here, unless there is no other. */
export function cardText(facts: MachineFacts | null, t: TFunction, locale: string): string | null {
  const all = facts?.graphicsCards ?? []
  const ready = readyCards(all)
  const cards = ready.length > 0 ? ready : all
  if (cards.length === 0) return null
  const largest = Math.max(...cards.map((c) => c.memoryMiB))
  if (largest === 0) return t('web.settings.machines.graphicsCards', { count: cards.length })
  const memory = memoryText(largest, locale)
  return cards.length === 1 ? t('web.settings.machines.card', { memory }) : t('web.settings.machines.cards', { count: cards.length, memory })
}

export const SYSTEM_KEYS: Readonly<Record<Machine['system'], string>> = {
  linux: 'web.settings.machines.system.linux',
  windows: 'web.settings.machines.system.windows',
  macos: 'web.settings.machines.system.macos',
}
export const ISOLATION_KEYS: Readonly<Record<Machine['isolation'], string>> = {
  container: 'web.settings.machines.isolation.container',
  microvm: 'web.settings.machines.isolation.microvm',
  none: 'web.settings.machines.isolation.none',
}

/** "Windows Server 2025", "macOS 26 · Xcode 26.1": what a build there finds. A Linux machine has a container of ours for that. */
export const systemText = (m: Pick<Machine, 'system' | 'systemVersion' | 'facts'>, t: TFunction): string =>
  m.system === 'linux' ? t(SYSTEM_KEYS.linux) : [m.systemVersion || t(SYSTEM_KEYS[m.system]), ...(m.facts?.tools?.slice(0, 2) ?? [])].join(' · ')

/** The steps on a Mac until its screen can be seen, by what is missing. */
export const CONSENT_KEYS: Readonly<Record<MachineConsent, string>> = { screen: 'web.settings.machines.consent.screen', control: 'web.settings.machines.consent.control' }

// ---- how it is ----

export type Tone = 'good' | 'bad' | 'busy' | 'quiet'

const DAY_S = 86_400
/** "30 sec", "12 min", "3 hr 5 min", "4 days". */
export function awayText(since: string, now: number, locale: string): string {
  const seconds = Math.max(1, Math.floor((now - Date.parse(since)) / 1000))
  return seconds < DAY_S ? formatDuration(seconds, locale) : numberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(Math.floor(seconds / DAY_S))
}

/** The state in a few words, as the table's pill says it. What keeps it from working is said before that it works. */
export function stateOf(m: Pick<Machine, 'state' | 'awaySince' | 'isReady' | 'update' | 'notice' | 'emptiedAt' | 'emptiesAt' | 'running' | 'facts'>, now: number, locale: string): Said & { tone: Tone } {
  const time = m.awaySince ? awayText(m.awaySince, now, locale) : null
  if (m.state === 'paused') return time ? { tone: 'bad', key: 'web.settings.machines.state.pausedAway', values: { time } } 
    : m.emptiedAt ? (m.running > 0 ? { tone: 'busy', key: 'web.settings.machines.state.emptying' } : { tone: 'quiet', key: 'web.settings.machines.state.emptied' })
    : m.emptiesAt ? { tone: 'busy', key: 'web.settings.machines.state.empties', values: { when: formatShortDateTime(m.emptiesAt, locale) ?? '' } }
    : { tone: 'quiet', key: 'web.settings.machines.state.paused' }
  if (m.state === 'away') return { tone: 'bad', key: 'web.settings.machines.state.away', values: { time: time ?? awayText(new Date(now).toISOString(), now, locale) } }
  if (m.state === 'outdated') return { tone: 'bad', key: 'web.settings.machines.state.outdated' }
  if (m.notice?.kind === 'clock') return { tone: 'bad', key: 'web.settings.machines.state.clock' }
  if (!m.isReady) return m.update?.problem ? { tone: 'bad', key: 'web.settings.machines.state.noImage' } : { tone: 'busy', key: 'web.settings.machines.state.gettingReady' }
  if (m.notice?.kind === 'full') return { tone: 'bad', key: 'web.settings.machines.state.full' }
  const missing = m.facts?.missingConsents?.length ?? 0
  if (missing > 0) return { tone: 'busy', key: 'web.settings.machines.state.consents', values: { count: missing } }
  return { tone: 'good', key: 'web.settings.machines.state.works' }
}

/** It is on its way to work, or to be empty, so the page looks often. */
export const isOnItsWay = (m: Pick<Machine, 'state' | 'isReady' | 'update' | 'emptiedAt' | 'running' | 'awaySince'>): boolean =>
  (m.state === 'works' && (!m.isReady || m.update?.state === 'updating')) || (m.emptiedAt !== null && m.running > 0 && !m.awaySince)

export const LOAD_PARTS = ['processors', 'memory', 'disk'] as const
export type LoadPart = (typeof LOAD_PARTS)[number]
export const LOAD_KEYS: Readonly<Record<LoadPart, string>> = {
  processors: 'web.settings.machines.load.processors',
  memory: 'web.settings.machines.load.memory',
  disk: 'web.settings.machines.load.disk',
}
/** In so many minutes a machine can be emptied; 0: now. The first one is what the window proposes while somebody works there. */
export const EMPTY_IN_MINUTES = [10, 30, 60, 0] as const
/** From here on the bar warns. */
export const BUSY_PERCENT = 85

/** The table's one bar: what is used the most. Nothing is known of a machine that is away: what it said last is not how it is. */
export function loadOf(m: Pick<Machine, 'load' | 'awaySince'>): { part: LoadPart; percent: number } | null {
  const load: MachineLoad | null = m.awaySince ? null : m.load
  if (!load) return null
  return LOAD_PARTS.map((part) => ({ part, percent: load[part] })).reduce((most, one) => (one.percent > most.percent ? one : most))
}

/** What an administrator should know or do, in the order in which it matters. `problem` is what the machine itself said, in English. */
export function adviceOf(m: Machine, newestVersion: string | null, locale: string): Array<Said & { id: string; tone: 'bad' | 'info'; problem?: string }> {
  const out: ReturnType<typeof adviceOf> = []
  const { update, notice } = m
  const at = update?.at ? formatShortDateTime(update.at, locale) : null
  if (m.emptiesAt) out.push({ id: 'empties', tone: 'info', key: 'web.settings.machines.advice.empties', values: { when: formatShortDateTime(m.emptiesAt, locale) ?? '' } })
  if (m.emptiedAt) out.push({ id: 'emptied', tone: 'info', key: m.running > 0 ? 'web.settings.machines.advice.emptying' : 'web.settings.machines.advice.emptied' })
  if (notice?.kind === 'copy') out.push({ id: 'copy', tone: 'bad', key: 'web.settings.machines.advice.copy', values: { when: formatShortDateTime(notice.at, locale) ?? '' } })
  if (notice?.kind === 'clock') out.push({ id: 'clock', tone: 'bad', key: 'web.settings.machines.advice.clock' })
  if (notice?.kind === 'full') out.push({ id: 'full', tone: 'bad', key: 'web.settings.machines.advice.full' })
  else if (m.load && !m.awaySince && m.load.disk > BUSY_PERCENT) out.push({ id: 'disk', tone: 'bad', key: 'web.settings.machines.advice.disk', values: { percent: Math.round(m.load.disk) } })
  for (const consent of m.facts?.missingConsents ?? []) out.push({ id: `consent-${consent}`, tone: 'info', key: CONSENT_KEYS[consent] })
  if (m.state === 'outdated') out.push({ id: 'outdated', tone: 'bad', key: 'web.settings.machines.advice.outdated', values: { version: m.version } })
  if (!m.isReady && !m.awaySince) {
    out.push(update?.problem ? { id: 'image', tone: 'bad', key: 'web.settings.machines.advice.noImage', problem: update.problem } : { id: 'image', tone: 'info', key: 'web.settings.machines.advice.gettingReady' })
  }
  if (update?.state === 'went_back' && update.version) {
    out.push({ id: 'went-back', tone: 'bad', key: 'web.settings.machines.advice.wentBack', values: { version: update.version, before: m.version, when: at ?? '' }, ...(m.isReady && update.problem ? { problem: update.problem } : {}) })
  }
  if (update?.state === 'waiting' && update.version) {
    out.push({ id: 'waiting', tone: 'info', key: at ? 'web.settings.machines.advice.waiting' : 'web.settings.machines.advice.waitingNoTime', values: { version: update.version, ...(at ? { when: at } : {}) } })
  }
  if (update?.state === 'updating' && update.version) out.push({ id: 'updating', tone: 'info', key: 'web.settings.machines.advice.updating', values: { version: update.version } })
  if (update?.state === 'off' && newestVersion && isOlder(m.version, newestVersion)) out.push({ id: 'off', tone: 'info', key: 'web.settings.machines.advice.updatesOff', values: { version: newestVersion } })
  return out
}

/** `1.9.0` before `1.10.0`. */
export function isOlder(version: string, than: string): boolean {
  const [a, b] = [version.split('.').map(Number), than.split('.').map(Number)]
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0)
  return false
}

export function seenText(m: Pick<Machine, 'awaySince' | 'lastSeenAt'>, now: number, locale: string): string | null {
  return m.awaySince && m.lastSeenAt ? formatRelative(m.lastSeenAt, now, { locale }) : null
}

/** What the search looks at: the name, the pool, the labels, the system and the graphics cards. */
export function matchesMachine(m: Machine, text: string, pool = ''): boolean {
  return holdsWords(text, m.name, pool, ...m.labels, m.system, m.systemVersion, ...(m.facts?.graphicsCards.map((c) => c.name) ?? []))
}

/** The machine whose details stand below the table. */
export const chosenOf = (items: readonly Machine[], id: string | null): Machine | null => items.find((m) => m.id === id) ?? null

// ---- refusals ----

const LIMIT_KEYS: Readonly<Record<string, string>> = {
  keys: 'web.settings.machines.problem.tooManyKeys',
  machines: 'web.settings.machines.problem.tooMany',
  people: 'web.settings.machines.problem.tooManyPeople',
  pools: 'web.settings.machines.problem.tooManyPools',
}

/** The words for a refused change of a machine. */
export function machineProblem(error: unknown): SettingsProblem {
  if (reasonOf(error) === 'name_taken') return { key: 'web.settings.machines.problem.nameTaken' }
  if (codeOf(error) === 'confirm_mismatch') return { key: 'web.settings.machines.problem.nameMismatch' }
  if (codeOf(error) === 'limit_reached') {
    const key = LIMIT_KEYS[detailString(error, 'what') ?? '']
    if (key) return { key, values: { limit: detailNumber(error, 'limit') ?? 0 } }
  }
  const problem = settingsProblem(error)
  return problem.gone ? { ...problem, key: 'web.settings.machines.problem.gone' } : problem
}
