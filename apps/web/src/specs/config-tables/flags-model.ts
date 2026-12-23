/** What a list of feature flags says (DBR-5, docs/specs/feature-flags.md), in words. */
import type { FeatureFlag, FeatureFlagReads, FeatureFlagState, FEATURE_FLAG_VIEWS } from '@nexgile/platform-client'
import { flagStateOf } from '@nexgile/spec-model/feature-flags'
import { formatNumber } from '../../format'
import { dayWords, type Words } from './model'

export type FlagsView = (typeof FEATURE_FLAG_VIEWS)[number]

export const VIEW_KEYS: Readonly<Record<FlagsView, string>> = {
  all: 'specs.configTables.flags.view.all',
  changed: 'specs.configTables.flags.view.changed',
  unknown: 'specs.configTables.flags.view.unknown',
  same: 'specs.configTables.flags.view.same',
}
export const NONE_KEYS: Readonly<Record<FlagsView, string>> = {
  all: 'specs.configTables.flags.none.words',
  changed: 'specs.configTables.flags.none.changed',
  unknown: 'specs.configTables.flags.none.unknown',
  same: 'specs.configTables.flags.none.same',
}
const PATH_KEYS: Readonly<Record<FeatureFlag['livePath'], string>> = {
  on: 'specs.configTables.flags.path.on',
  off: 'specs.configTables.flags.path.off',
  both: 'specs.configTables.flags.path.both',
  unknown: 'specs.configTables.flags.path.unknown',
}

/** Whether customers go through the code behind a flag. One that the newest file does not have says nothing of it. */
export const pathWords = ({ livePath, states }: Pick<FeatureFlag, 'livePath' | 'states'>): string => (states.length === 0 ? 'specs.configTables.flags.path.gone' : PATH_KEYS[livePath])

type State = Pick<FeatureFlagState, 'state' | 'percent'>
export const stateWords = ({ state, percent }: State): Words => {
  if (state === 'share') return percent === null ? { key: 'specs.configTables.flags.state.part' } : { key: 'specs.configTables.flags.state.share', values: { percent: formatNumber(percent) } }
  return { key: { on: 'specs.configTables.flags.state.on', off: 'specs.configTables.flags.state.off', rule: 'specs.configTables.flags.state.rule', unknown: 'specs.configTables.flags.state.unknown' }[state] }
}
/** A state as a row holds it (`on`, `20 %`). */
export const cellWords = (cell: string): Words => {
  const state = flagStateOf(cell)
  return stateWords({ state: state.state, percent: state.state === 'share' ? state.percent : null })
}

/** Since when: the day that the file says, or since which export every one says the same. */
export const sinceWords = ({ since, seenSince, state }: Pick<FeatureFlagState, 'since' | 'seenSince' | 'state'>): Words | null =>
  since !== null ? { key: 'specs.configTables.flags.since', values: { day: dayWords(since) } } : state === 'unknown' ? null : { key: 'specs.configTables.flags.seenSince', values: { day: dayWords(seenSince) } }

/** Those that customers use first. */
export const statesInOrder = (states: readonly FeatureFlagState[]): FeatureFlagState[] => [...states.filter((s) => s.live), ...states.filter((s) => !s.live)]

export type AnsweredReads = Extract<FeatureFlagReads, { state: 'answered' }>
type FlagRead = AnsweredReads['flags'][number]

export interface ReadsReport {
  /** Flags of the list that no code reads. */
  unused: FlagRead[]
  /** Flags that the code reads and whose state nobody knows: some of the list, and names that it does not have. */
  unknownOfList: FlagRead[]
  unknown: AnsweredReads['unknown']
  read: FlagRead[]
}
export const reportOf = ({ flags, unknown }: AnsweredReads): ReadsReport => ({
  unused: flags.filter((f) => f.reads === 0),
  unknownOfList: flags.filter((f) => f.reads > 0 && f.livePath === 'unknown'),
  unknown,
  read: flags.filter((f) => f.reads > 0),
})

/** What the Uses page says of uses, said of flags. */
export const FLAG_MACHINE_WORDS: Readonly<Record<string, string>> = {
  'specs.codeUses.asleep': 'specs.configTables.flags.machine.asleep',
  'specs.codeUses.startingUp': 'specs.configTables.flags.machine.startingUp',
  'specs.codeUses.building': 'specs.configTables.flags.machine.building',
  'specs.codeUses.buildingFirst': 'specs.configTables.flags.machine.buildingFirst',
  'specs.codeUses.noGraph.notAvailable': 'specs.configTables.flags.machine.notAvailable',
  'specs.codeUses.noGraph.off': 'specs.configTables.flags.machine.off',
  'specs.codeUses.unavailable.oldVersion': 'specs.configTables.flags.machine.oldVersion',
  'specs.codeUses.unavailable.tooMany': 'specs.configTables.flags.machine.tooMany',
  'specs.codeUses.errors.notRead': 'specs.configTables.flags.machine.notRead',
  'specs.codeUses.errors.noMachines': 'specs.configTables.flags.machine.noMachines',
}
