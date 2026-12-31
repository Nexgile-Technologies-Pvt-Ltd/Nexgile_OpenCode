/**
 * What a box says about itself (MAP-3), for what the person asked the map to show: its state, the work on it, how much of it is proved, or what
 * changed since the last release. While it shows features (DGN-4) these are chips on the box, and it says only that its text and the code differ. Pure.
 *
 * Each of these is a sign (`SignIs`), which the styles know by its border, and words. `legendOf` says what the words on the map mean: only of
 * those that stand there. A box without words is one too: people, stores and systems of others are not looked up in the code.
 */
import type { TFunction } from 'i18next'
import { DESIGN_MAP_LIMITS, type DesignMap, type DesignMapBox, type DesignMapFact, type DesignMapShow, type DesignMapState, type DesignMapWork, type MapFeature } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { statusLabel } from '../items/statuses'
import { hasOpen } from './map-features'
import { isUnnamed } from './map-part'
import { inOrder, type MapAbout, type MapShow, type ShownItem, type ShownMap } from './map-model'

export type SignIs = DesignMapState | 'concluded' | 'work' | 'waits' | 'proved' | 'failed' | 'unproved' | 'changed' | 'features' | 'open' | 'quiet' | 'hidden'
export interface BoxSign {
  words: string
  is: SignIs
}

export const SHOW_KEYS: Readonly<Record<MapShow, string>> = {
  features: 'specs.designMap.show.features',
  state: 'specs.designMap.show.state',
  work: 'specs.designMap.show.work',
  tests: 'specs.designMap.show.tests',
  changes: 'specs.designMap.show.changes',
}
/** What has to be readable for it; the state says it itself. */
const NEEDS: Readonly<Record<MapShow, DesignMapFact | null>> = { features: null, state: null, work: 'work', tests: 'tests', changes: 'changes' }

/** They have no code of their own that somebody could compare. */
const NOT_LOOKED_UP = new Set<DesignMapBox['kind']>(['person', 'outside', 'store'])

function stateOf(t: TFunction, box: DesignMapBox): BoxSign | null {
  const { state } = box
  // DGN-1: an agent says that it is there, and nobody confirmed it: whether its text matches is the smaller question
  if (box.concludedFrom && state !== 'differs') return { is: 'concluded', words: t('specs.designMap.state.concluded') }
  if (state === 'matches') return { is: state, words: t('specs.designMap.state.matches') }
  if (state === 'differs') return { is: state, words: t('specs.designMap.state.differs', { count: Math.max(1, box.differences) }) }
  if (state === 'decided') return { is: state, words: t('specs.designMap.state.decided') }
  if (state === 'unknown') return { is: state, words: t('specs.designMap.state.unknown') }
  if (NOT_LOOKED_UP.has(box.kind)) return null
  if (state === 'not_written') return { is: state, words: t('specs.designMap.state.notWritten') }
  if (box.checkedAt !== null) return { is: state, words: t('specs.designMap.state.notLately') }
  // a piece whose text names no code has nothing that could be compared
  return box.level === 'piece' && box.code.length === 0 ? null : { is: state, words: t('specs.designMap.state.notChecked') }
}

/** What an item that somebody works on is at now. */
export const workWords = (t: TFunction, work: Pick<DesignMapWork, 'status' | 'run'>): string =>
  work.run === null ? statusLabel(t, work) : t(work.run === 'needs_you' ? 'specs.designMap.work.waits' : 'specs.designMap.work.agent')

/** The work that is named beside a box: beside the open part only what none of the pieces in it names. */
export function workBeside(item: ShownItem): { work: readonly DesignMapWork[]; count: number } {
  if (item.is === 'group') return { work: [], count: 0 }
  const { work, workCount } = item.box
  const inside = new Set((item.inside ?? []).flatMap((p) => (p.is === 'box' ? p.box.work.map((w) => w.id) : [])))
  const own = work.filter((w) => !inside.has(w.id))
  return { work: own, count: own.length === 0 ? 0 : workCount - (work.length - own.length) }
}

function workOf(t: TFunction, { work, workCount }: DesignMapBox): BoxSign | null {
  if (workCount === 0) return null
  const is = work.some((w) => w.run === 'needs_you') ? 'waits' : 'work'
  return { is, words: workCount === 1 && work[0] ? workWords(t, work[0]) : t('specs.designMap.work.items', { count: workCount }) }
}

function testsOf(t: TFunction, { tests }: DesignMapBox): BoxSign | null {
  if (!tests) return null
  const { criteria, proved, failed } = tests
  if (failed > 0) return { is: 'failed', words: t('specs.designMap.tests.failed', { proved, criteria, count: failed }) }
  return { is: proved === criteria ? 'proved' : 'unproved', words: t('specs.designMap.tests.proved', { proved, criteria }) }
}

function changesOf(t: TFunction, { since }: DesignMapBox): BoxSign | null {
  if (!since) return null
  const words = [since.text && t(since.text === 'new' ? 'specs.designMap.changes.new' : 'specs.designMap.changes.changed'), since.done > 0 && t('specs.designMap.changes.done', { count: since.done })].filter(Boolean)
  return words.length === 0 ? null : { is: 'changed', words: words.join(', ') }
}

const SIGNS: Readonly<Record<MapShow, (t: TFunction, box: DesignMapBox) => BoxSign | null>> = { features: (t, box) => (isUnnamed(box) ? { is: 'hidden', words: '' } : box.state === 'differs' ? stateOf(t, box) : null), state: stateOf, work: workOf, tests: testsOf, changes: changesOf }

/** Null: there is nothing to say of it. */
export function signOf(t: TFunction, box: DesignMapBox, { show, failed }: MapAbout): BoxSign | null {
  const needs = NEEDS[show]
  if (needs !== null && failed.includes(needs)) return NOT_LOOKED_UP.has(box.kind) ? null : { is: 'unknown', words: t('specs.designMap.state.unknown') }
  return SIGNS[show](t, box)
}

/** "3 features, 1 open"; null where none lives. */
export function featureWords(t: TFunction, features: readonly MapFeature[]): string | null {
  if (features.length === 0) return null
  const open = features.filter(hasOpen).length
  return [t('specs.designMap.features.count', { count: features.length }), open > 0 && t('specs.designMap.features.withOpen', { count: open })].filter(Boolean).join(', ')
}

/** Of what is joined: how many have something that somebody should see. */
export function signOfGroup(t: TFunction, boxes: readonly DesignMapBox[], { show }: MapAbout, features: readonly MapFeature[] = []): BoxSign | null {
  if (show === 'features') {
    if (boxes.some(isUnnamed)) return { is: 'hidden', words: '' }
    const words = featureWords(t, features)
    return words === null ? null : { is: 'features', words }
  }
  const differ = show === 'state' ? boxes.filter((b) => b.state === 'differs').length : 0
  return differ === 0 ? null : { is: 'differs', words: t('specs.designMap.more.differ', { count: differ }) }
}

/** "Looked up on 27 December 2026", when that is what the state is about. */
export const lookedUp = (t: TFunction, box: DesignMapBox, about: MapAbout): string | null =>
  about.show === 'state' && box.checkedAt !== null && signOf(t, box, about) ? t('specs.designMap.box.checked', { date: formatDate(box.checkedAt) }) : null

// ── the legend ──────────────────────────────────────────────────────────────

export interface LegendEntry {
  is: SignIs | 'none'
  words: string
  means: string
}

/** What a box without a word is called, for each thing that the map shows. */
const NONE_KEYS: Readonly<Record<DesignMapShow, string>> = {
  state: 'specs.designMap.legend.none.state',
  work: 'specs.designMap.legend.none.work',
  tests: 'specs.designMap.legend.none.tests',
  changes: 'specs.designMap.legend.none.changes',
}

/** What the words on this map mean, in the order of what matters most. */
export function legendOf(t: TFunction, map: ShownMap, release: DesignMap['release']): LegendEntry[] {
  const { about } = map
  const boxes = inOrder(map).flatMap((i) => (i.is === 'box' ? [i.box] : i.hides.filter((b) => b.state === 'differs')))
  const signs = boxes.map((box) => ({ box, sign: signOf(t, box, about) }))
  const has = (is: SignIs, when: (box: DesignMapBox) => boolean = () => true) => signs.some(({ box, sign }) => sign?.is === is && when(box))
  const entry = (is: LegendEntry['is'], isThere: boolean, words: string, means: string, values: Record<string, unknown> = {}): LegendEntry[] => (isThere ? [{ is, words: t(words, values), means: t(means, values) }] : [])
  const none = (means: string, values?: Record<string, unknown>) => entry('none', signs.some(({ sign }) => sign === null), about.show === 'features' ? '' : NONE_KEYS[about.show], means, values)
  const unknown = entry('unknown', has('unknown'), 'specs.designMap.state.unknown', 'specs.designMap.legend.unknown')
  switch (about.show) {
    case 'features': {
      const features = inOrder(map).flatMap((i) => i.features)
      return [
        ...entry('open', features.some(hasOpen), 'specs.designMap.legend.open', 'specs.designMap.legend.openMeans'),
        ...entry('quiet', features.some((f) => !hasOpen(f)), 'specs.designMap.legend.quiet', 'specs.designMap.legend.quietMeans'),
        ...entry('differs', has('differs'), 'specs.designMap.legend.difference', 'specs.designMap.legend.differs'),
        ...entry('hidden', map.items.some((i) => (i.is === 'box' ? [i.box] : i.hides).some(isUnnamed)), 'specs.designMap.legend.hidden', 'specs.designMap.legend.hiddenMeans'),
      ]
    }
    case 'state':
      return [
        ...entry('differs', has('differs'), 'specs.designMap.legend.difference', 'specs.designMap.legend.differs'),
        ...unknown,
        ...entry('decided', has('decided'), 'specs.designMap.state.decided', 'specs.designMap.legend.decided'),
        ...entry('concluded', has('concluded'), 'specs.designMap.state.concluded', 'specs.designMap.legend.concluded'),
        ...entry('not_checked', has('not_checked', (b) => b.checkedAt !== null), 'specs.designMap.state.notLately', 'specs.designMap.legend.notLately', { count: DESIGN_MAP_LIMITS.checkedDays }),
        ...entry('not_checked', has('not_checked', (b) => b.checkedAt === null), 'specs.designMap.state.notChecked', 'specs.designMap.legend.notChecked'),
        ...entry('not_written', has('not_written'), 'specs.designMap.state.notWritten', 'specs.designMap.legend.notWritten'),
        ...entry('matches', has('matches'), 'specs.designMap.state.matches', 'specs.designMap.legend.matches'),
        ...none('specs.designMap.legend.noState'),
      ]
    case 'work':
      return [
        ...unknown,
        ...entry('waits', has('waits'), 'specs.designMap.work.waits', 'specs.designMap.legend.waits'),
        ...entry('work', has('work'), 'specs.designMap.show.work', 'specs.designMap.legend.work'),
        ...none('specs.designMap.legend.noWork'),
      ]
    case 'tests':
      return [
        ...unknown,
        ...entry('failed', has('failed'), 'specs.designMap.legend.fail', 'specs.designMap.legend.failed'),
        ...entry('proved', has('proved') || has('unproved') || has('failed'), 'specs.designMap.legend.prove', 'specs.designMap.legend.proved'),
        ...none('specs.designMap.legend.noTests'),
      ]
    case 'changes': {
      // without a release there is nothing to compare with, and no box says anything
      if (release === null) return unknown
      const of = { release: release.name }
      return [
        ...unknown,
        ...entry('changed', has('changed', (b) => b.since?.text === 'new'), 'specs.designMap.changes.new', 'specs.designMap.legend.new', of),
        ...entry('changed', has('changed', (b) => b.since?.text === 'changed'), 'specs.designMap.changes.changed', 'specs.designMap.legend.changed', of),
        ...entry('changed', has('changed', (b) => (b.since?.done ?? 0) > 0), 'specs.designMap.legend.doneItems', 'specs.designMap.legend.done', of),
        ...none('specs.designMap.legend.noChanges', of),
      ]
    }
  }
}
