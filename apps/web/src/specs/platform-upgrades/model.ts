/** IMP-9: the pages Platform upgrades as data: the words of ways, risks, verdicts and refusals. */
import {
  PLATFORM_LIMITS,
  type ApiVersionStateName,
  type Platform,
  type PlatformClass,
  type PlatformFinding,
  type PlatformOverview,
  type PlatformReadNote,
  type PlatformRisk,
  type PlatformState,
  type PlatformUpgradeNote,
  type PlatformWay,
  type SAP_WAY_NAMES,
  type SALESFORCE_WAY_NAMES,
  type SinceBeforeName,
  type UpgradeList,
  type UpgradeVerdict,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import { CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type UpgradesProblem = SpecsProblem & { /** What the page shows is no longer what is there: it reads again. */ stale?: boolean }

export const PLATFORM_KEYS = { salesforce: 'specs.upgrades.platform.salesforce', sap: 'specs.upgrades.platform.sap' } as const satisfies Record<Platform, string>
export const RISK_KEYS = { high: 'specs.upgrades.risk.high', medium: 'specs.upgrades.risk.medium', low: 'specs.upgrades.risk.low' } as const satisfies Record<PlatformRisk, string>
export const CLASS_KEYS = { standard: 'specs.upgrades.class.standard', configured: 'specs.upgrades.class.configured', custom: 'specs.upgrades.class.custom' } as const satisfies Record<PlatformClass, string>

interface WayWords {
  name: string
  /** What it is, and why an upgrade puts it at that risk. */
  text: string
}
const SALESFORCE_WORDS = {
  standard: { name: 'specs.upgrades.way.sf.standard', text: 'specs.upgrades.way.sf.standardText' },
  package: { name: 'specs.upgrades.way.sf.package', text: 'specs.upgrades.way.sf.packageText' },
  settings: { name: 'specs.upgrades.way.sf.settings', text: 'specs.upgrades.way.sf.settingsText' },
  flow: { name: 'specs.upgrades.way.sf.flow', text: 'specs.upgrades.way.sf.flowText' },
  old_automation: { name: 'specs.upgrades.way.sf.oldAutomation', text: 'specs.upgrades.way.sf.oldAutomationText' },
  apex: { name: 'specs.upgrades.way.sf.apex', text: 'specs.upgrades.way.sf.apexText' },
  trigger: { name: 'specs.upgrades.way.sf.trigger', text: 'specs.upgrades.way.sf.triggerText' },
  page: { name: 'specs.upgrades.way.sf.page', text: 'specs.upgrades.way.sf.pageText' },
} as const satisfies Record<(typeof SALESFORCE_WAY_NAMES)[number], WayWords>
const SAP_WORDS = {
  standard: { name: 'specs.upgrades.way.sap.standard', text: 'specs.upgrades.way.sap.standardText' },
  settings: { name: 'specs.upgrades.way.sap.settings', text: 'specs.upgrades.way.sap.settingsText' },
  extension: { name: 'specs.upgrades.way.sap.extension', text: 'specs.upgrades.way.sap.extensionText' },
  exit: { name: 'specs.upgrades.way.sap.exit', text: 'specs.upgrades.way.sap.exitText' },
  program: { name: 'specs.upgrades.way.sap.program', text: 'specs.upgrades.way.sap.programText' },
  enhancement: { name: 'specs.upgrades.way.sap.enhancement', text: 'specs.upgrades.way.sap.enhancementText' },
  modification: { name: 'specs.upgrades.way.sap.modification', text: 'specs.upgrades.way.sap.modificationText' },
  copy: { name: 'specs.upgrades.way.sap.copy', text: 'specs.upgrades.way.sap.copyText' },
} as const satisfies Record<(typeof SAP_WAY_NAMES)[number], WayWords>
export const wayWords = (platform: Platform, way: PlatformWay): WayWords => (platform === 'sap' ? (SAP_WORDS as Partial<Record<PlatformWay, WayWords>>) : (SALESFORCE_WORDS as Partial<Record<PlatformWay, WayWords>>))[way] ?? SAP_WORDS.standard

export const LIST_KEYS = {
  touched: 'specs.upgrades.list.touched',
  maybe: 'specs.upgrades.list.maybe',
  not_named: 'specs.upgrades.list.notNamed',
  nothing_to_do: 'specs.upgrades.list.nothingToDo',
} as const satisfies Record<UpgradeList, string>
/** What a list means, said above it: that nothing was found is no word on whether a component goes on working. */
export const LIST_TEXT_KEYS = {
  touched: 'specs.upgrades.list.touchedText',
  maybe: 'specs.upgrades.list.maybeText',
  not_named: 'specs.upgrades.list.notNamedText',
  nothing_to_do: 'specs.upgrades.list.nothingToDoText',
} as const satisfies Record<UpgradeList, string>
/** The order on the page: what needs somebody first. */
export const LISTS = ['touched', 'maybe', 'not_named', 'nothing_to_do'] as const satisfies readonly UpgradeList[]
export const listOf = (finding: Pick<PlatformFinding, 'verdict'> | null): UpgradeList => finding?.verdict ?? 'not_named'

export const SAY_KEYS = { touched: 'specs.upgrades.say.touched', maybe: 'specs.upgrades.say.maybe', nothing_to_do: 'specs.upgrades.say.nothingToDo' } as const satisfies Record<UpgradeVerdict, string>
export const SINCE_KEYS = { new: 'specs.upgrades.since.new', changed: 'specs.upgrades.since.changed', gone: 'specs.upgrades.since.gone' } as const satisfies Record<SinceBeforeName, string>

export const READ_NOTE_KEYS = { not_read: 'specs.upgrades.repository.notRead', part: 'specs.upgrades.repository.part', too_many_files: 'specs.upgrades.repository.tooManyFiles' } as const satisfies Record<PlatformReadNote, string>
export const NOTE_KEYS = { waiting: 'specs.upgrades.notes.waiting', read: 'specs.upgrades.notes.read', not_read: 'specs.upgrades.notes.notRead', changed: 'specs.upgrades.notes.changed' } as const satisfies Record<PlatformUpgradeNote['state'], string>
export const API_STATE_KEYS = {
  retired: 'specs.upgrades.api.retired',
  ending: 'specs.upgrades.api.ending',
  supported: 'specs.upgrades.api.supported',
  unknown: 'specs.upgrades.api.unknown',
} as const satisfies Record<ApiVersionStateName, string>

export const isAtWork = (state: PlatformState): boolean => state === 'waiting' || state === 'running'
/** How often a page asks again while a job is at work, beside the event that says it is done. */
export const AT_WORK_MS = 4_000

/** Changes with each reading and with each risk that somebody sets: the list of components shows both, so it is read again. */
export const roundOf = ({ takenAt, platforms }: Pick<NonNullable<PlatformOverview['inventory']>, 'takenAt' | 'platforms'>): string =>
  JSON.stringify([takenAt, platforms.map((p) => [p.platform, p.ways.map((w) => [w.way, w.risk])])])

export function upgradesProblem(error: unknown): UpgradesProblem {
  const reason = reasonOf(error)
  if (reason === 'file_not_found') return { key: 'specs.upgrades.errors.fileNotFound' }
  if (reason === 'file_not_ready') return { key: 'specs.upgrades.errors.fileNotReady' }
  if (reason === 'upgrade_closed') return { key: 'specs.upgrades.errors.closed', stale: true }
  if (reason === 'not_compared') return { key: 'specs.upgrades.errors.notCompared', stale: true }
  if (reason === 'inventory_changed') return { key: 'specs.upgrades.errors.inventoryChanged', stale: true }
  const code = codeOf(error)
  if (code === 'version_conflict' || reason === 'changed_meanwhile') return CHANGED_MEANWHILE
  if (code === 'feature_disabled') return { key: 'specs.upgrades.errors.off', stale: true }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.upgrades.errors.tooMany', values: { max: formatNumber(PLATFORM_LIMITS.upgrades) } }
  if (code === 'not_found') return { key: 'specs.upgrades.errors.gone', stale: true, gone: true }
  return specsProblem(error)
}

/** What is wrong with a line somebody typed, as an i18n key with its values. */
export function lineFault(text: string, max: number, missing: string): { key: string; values?: Record<string, string> } | null {
  const typed = Array.from(text.trim()).length
  if (typed === 0) return { key: missing }
  return typed > max ? { key: 'specs.upgrades.errors.tooLong', values: { max: formatNumber(max) } } : null
}
