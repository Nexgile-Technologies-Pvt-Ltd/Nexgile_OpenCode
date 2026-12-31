/** What the map says in words (MAP-2): the kinds, what is known of a box and the code, and a whole box for somebody who hears it. */
import type { TFunction } from 'i18next'
import type { DesignMapBox, DesignMapKind } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { isUnnamed } from './map-part'
import { INSIDE, tiesOf, type GroupKey, type MapAbout, type ShownItem, type ShownMap } from './map-model'
import { hasOpen } from './map-features'
import type { BoxWords, ChipWords } from './map-scene'
import { featureWords, lookedUp, signOf, signOfGroup, workWords } from './map-states'

export const KIND_KEYS: Readonly<Record<DesignMapKind, string>> = {
  person: 'specs.designMap.kind.person',
  application: 'specs.designMap.kind.application',
  service: 'specs.designMap.kind.service',
  job: 'specs.designMap.kind.job',
  store: 'specs.designMap.kind.store',
  outside: 'specs.designMap.kind.outside',
  piece: 'specs.designMap.kind.piece',
}
const MORE_KEYS: Readonly<Record<GroupKey, string>> = {
  person: 'specs.designMap.more.person',
  application: 'specs.designMap.more.application',
  service: 'specs.designMap.more.service',
  job: 'specs.designMap.more.job',
  store: 'specs.designMap.more.store',
  outside: 'specs.designMap.more.outside',
  piece: 'specs.designMap.more.piece',
  [INSIDE]: 'specs.designMap.more.inside',
}

/** Where only the state of a box is asked for. */
export const STATE: MapAbout = { show: 'state', failed: [] }

/** The sign at a box whose code must not be touched (MAP-5). */
const signWords = (t: TFunction, count: number): string | null => (count === 0 ? null : t('specs.doNotTouch.sign', { count }))

const plain = (name: string): string => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** DGN-1: what the code calls a box ("OrderingApi"), when people call it something else ("Ordering"). */
export const calledInCode = ({ name, component }: Pick<DesignMapBox, 'name' | 'component'>): string | null => (component !== null && plain(component) !== plain(name) ? component : null)

/** The features that live on a box, each as a chip; none while the map shows something else. */
function chipsOf(t: TFunction, { features }: ShownItem, { show, look = null }: MapAbout): ChipWords | undefined {
  if (show !== 'features' || features.length === 0) return undefined
  return { items: features.map((f) => ({ id: f.id, words: f.title, isOpen: hasOpen(f) })), first: look, more: (count) => t('specs.designMap.features.more', { count }) }
}

export function boxWords(t: TFunction, item: ShownItem, about: MapAbout = STATE): BoxWords {
  const mark = signWords(t, item.marks)
  // somebody with a part of the project is told nothing of the others (DGN-4)
  if (item.is === 'group' && item.hides.some(isUnnamed)) return { name: t('specs.designMap.part.others', { count: item.count }), called: null, line: null, state: signOfGroup(t, item.hides, about), mark }
  if (item.is === 'group') return { name: t(MORE_KEYS[item.key], { count: item.count }), called: null, line: t(item.isOpen ? 'specs.designMap.more.close' : 'specs.designMap.more.open'), state: signOfGroup(t, item.hides, about, item.features), mark }
  const { box } = item
  // a name alone says little: what it is stands under it until somebody says what it is for
  return { name: box.name, called: about.withCalled ? calledInCode(box) : null, line: isUnnamed(box) ? null : (box.line ?? t(KIND_KEYS[box.kind])), state: signOf(t, box, about), mark, chips: chipsOf(t, item, about) }
}

/** What a box says to somebody who hears it: first the words that stand in it, as they stand there, then what it is and its arrows. */
export function spokenWords(t: TFunction, map: ShownMap, item: ShownItem, locale: string): string {
  const { about } = map
  const { name, called, line, state, mark } = boxWords(t, item, about)
  if (state?.is === 'hidden') return item.is === 'group' ? name : t('specs.designMap.part.notYours')
  const all = tiesOf(map, item.id)
  const isNamed = ({ item: other }: (typeof all.to)[number]) => boxWords(t, other, about).state?.is !== 'hidden'
  const ties = { to: all.to.filter(isNamed), from: all.from.filter(isNamed) }
  const named = (list: typeof ties.to) => formatList(list.map(({ item: other, word }) => (word === null ? boxWords(t, other).name : t('specs.designMap.says.withWord', { name: boxWords(t, other).name, word }))), { locale })
  const sentences = [
    name,
    called,
    line,
    state?.words,
    mark,
    item.is === 'box' ? featureWords(t, item.features) : null,
    item.is === 'box' ? lookedUp(t, item.box, about) : null,
    // the sign of the work is a link of its own beside the box; the box says that there is some
    item.is === 'box' && about.show !== 'work' && item.box.work[0] ? t('specs.designMap.says.work', { count: item.box.workCount, item: item.box.work[0].key, at: workWords(t, item.box.work[0]) }) : null,
    item.is === 'box' && item.box.line !== null ? t(KIND_KEYS[item.box.kind]) : null,
    item.is === 'box' && item.box.pieces > 0 ? t('specs.designMap.says.pieces', { count: item.box.pieces }) : null,
    ties.to.length > 0 ? t('specs.designMap.says.to', { names: named(ties.to) }) : null,
    ties.from.length > 0 ? t('specs.designMap.says.from', { names: named(ties.from) }) : null,
  ]
  // a line can be a sentence already
  return sentences.filter((s) => !!s).map((s) => s!.replace(/[.\s]+$/u, '')).join('. ')
}
