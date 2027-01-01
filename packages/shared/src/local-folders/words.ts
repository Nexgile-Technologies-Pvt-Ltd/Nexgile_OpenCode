/** What the desktop app says about folders of this computer for the cloud (CLI-7), in its windows and in the bar of the system. Browser-safe. */
import type { TFunction } from 'i18next'
import { shownLocale } from '../i18n/shown-locale.ts'
import type { FolderCall, FolderReach, FolderShareEnd, ShareFoldersNo } from './index.ts'

const REACHES: readonly FolderReach[] = ['off', 'read', 'write', 'commands']
/** Whether what the organisation allows holds this too. */
export const holds = (reach: FolderReach, needed: FolderReach): boolean => REACHES.indexOf(reach) >= REACHES.indexOf(needed)

export const END_WORDS: Record<FolderShareEnd, string> = {
  time: 'chat.localFolders.ended.time',
  elsewhere: 'chat.localFolders.ended.elsewhere',
  not_allowed: 'chat.localFolders.ended.notAllowed',
  signed_out: 'chat.localFolders.ended.signedOut',
  managed: 'chat.localFolders.ended.managed',
}

export const NO_WORDS: Record<ShareFoldersNo, string> = {
  whole_disk: 'chat.localFolders.no.wholeDisk',
  home: 'chat.localFolders.no.home',
  private: 'chat.localFolders.no.private',
  control: 'chat.localFolders.no.control',
  not_absolute: 'chat.localFolders.no.notThere',
  not_there: 'chat.localFolders.no.notThere',
  not_a_folder: 'chat.localFolders.no.notAFolder',
  too_many: 'chat.localFolders.no.tooMany',
  signed_out: 'chat.localFolders.no.signedOut',
  managed: 'chat.localFolders.ended.managed',
  rules: 'chat.localFolders.no.rules',
  switched_off: 'chat.localFolders.no.rules',
  computers: 'chat.localFolders.no.computers',
  unreachable: 'chat.localFolders.no.unreachable',
  failed: 'chat.localFolders.no.failed',
}

/** Why something was not done, in the list of what was done. */
const CALL_NO_WORDS: Record<string, string> = {
  outside: 'chat.localFolders.call.outside',
  linked: 'chat.localFolders.call.linked',
  not_there: 'chat.localFolders.call.notThere',
  read_only: 'chat.localFolders.call.readOnly',
  no_commands: 'chat.localFolders.call.noCommands',
  rule: 'chat.localFolders.call.rule',
  refused: 'chat.localFolders.call.refused',
  no_answer: 'chat.localFolders.call.noAnswer',
  changed: 'chat.localFolders.call.changed',
  exists: 'chat.localFolders.call.changed',
  too_large: 'chat.localFolders.call.tooLarge',
  no_sandbox: 'chat.localFolders.call.noSandbox',
  stopped: 'chat.localFolders.call.stopped',
}

const time = (at: Date): string => at.toLocaleTimeString(shownLocale(), { hour: '2-digit', minute: '2-digit' })

/** "today, 18:00", "tomorrow, 18:00", "7 January, 18:00". */
export function untilWords(until: string | number, t: TFunction, now: Date = new Date()): string {
  const at = new Date(until)
  if (at.toDateString() === now.toDateString()) return t('chat.localFolders.until.today', { time: time(at) })
  if (at.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString()) return t('chat.localFolders.until.tomorrow', { time: time(at) })
  return t('chat.localFolders.until.day', { day: at.toLocaleDateString(shownLocale(), { day: 'numeric', month: 'long' }), time: time(at) })
}

/** "now", "2 minutes ago", "14:05" of today, or the day with it. */
export function agoWords(at: number, t: TFunction, now: number = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return t('chat.localFolders.ago.now')
  if (minutes < 60) return t('chat.localFolders.ago.minutes', { count: minutes })
  const day = new Date(at)
  if (day.toDateString() === new Date(now).toDateString()) return time(day)
  return `${day.toLocaleDateString(shownLocale(), { day: 'numeric', month: 'short' })}, ${time(day)}`
}

const CALL_KEYS: Record<FolderCall['kind'], string> = {
  folders: 'chat.localFolders.did.folders',
  list: 'chat.localFolders.did.list',
  read: 'chat.localFolders.did.read',
  search: 'chat.localFolders.did.search',
  write: 'chat.localFolders.did.write',
  run: 'chat.localFolders.did.run',
}
const WANTED_KEYS: Record<FolderCall['kind'], string> = {
  folders: 'chat.localFolders.wanted.folders',
  list: 'chat.localFolders.wanted.list',
  read: 'chat.localFolders.wanted.read',
  search: 'chat.localFolders.wanted.search',
  write: 'chat.localFolders.wanted.write',
  run: 'chat.localFolders.wanted.run',
}

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

/** "Read budget.xlsx", "Wanted to read ../secret.txt". `isShort`: the name of the file alone. */
export function callWords(call: Pick<FolderCall, 'kind' | 'about' | 'state'>, t: TFunction, isShort = false): string {
  const about = isShort && call.kind !== 'run' && call.kind !== 'search' ? lastPart(call.about) : call.about
  return t((call.state === 'done' ? CALL_KEYS : WANTED_KEYS)[call.kind], { about })
}

/** What came of it, when it is something else than done. */
export function cameWords(call: Pick<FolderCall, 'state' | 'why' | 'exitCode'>, t: TFunction): string | null {
  if (call.state === 'running') return t('chat.localFolders.call.running')
  if (call.state === 'unknown') return t('chat.localFolders.call.unknown')
  if (call.state === 'no') return t(CALL_NO_WORDS[call.why ?? ''] ?? 'chat.localFolders.call.failed')
  if (call.exitCode !== undefined && call.exitCode !== 0) return call.exitCode === null ? t('chat.localFolders.call.timeOver') : t('chat.localFolders.call.exit', { code: call.exitCode })
  return null
}
