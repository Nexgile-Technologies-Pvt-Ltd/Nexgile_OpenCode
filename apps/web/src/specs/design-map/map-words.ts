/** What the map says in words (MAP-2): the kinds, what is known of a box and the code, and a whole box for somebody who hears it. */
import type { TFunction } from 'i18next'
import type { DesignMapKind } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { INSIDE, tiesOf, type GroupKey, type ShownItem, type ShownMap } from './map-model'
import type { BoxWords } from './map-scene'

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

export function boxWords(t: TFunction, item: ShownItem): BoxWords {
  if (item.is === 'group') return { name: t(MORE_KEYS[item.key], { count: item.count }), line: t(item.isOpen ? 'specs.designMap.more.close' : 'specs.designMap.more.open'), state: null }
  const { box } = item
  const state = box.state === 'matches' ? { is: 'matches' as const, words: t('specs.designMap.state.matches') } : box.state === 'differs' ? { is: 'differs' as const, words: t('specs.designMap.state.differs', { count: Math.max(1, box.differences) }) } : null
  return { name: box.name, line: box.line, state }
}

/** What a box says to somebody who hears it: first the words that stand in it, as they stand there, then what it is and its arrows. */
export function spokenWords(t: TFunction, map: ShownMap, item: ShownItem, locale: string): string {
  const { name, line, state } = boxWords(t, item)
  const ties = tiesOf(map, item.id)
  const named = (list: typeof ties.to) => formatList(list.map(({ item: other, word }) => (word === null ? boxWords(t, other).name : t('specs.designMap.says.withWord', { name: boxWords(t, other).name, word }))), { locale })
  const sentences = [
    name,
    line,
    state?.words,
    item.is === 'box' ? t(KIND_KEYS[item.box.kind]) : null,
    item.is === 'box' && item.box.pieces > 0 ? t('specs.designMap.says.pieces', { count: item.box.pieces }) : null,
    ties.to.length > 0 ? t('specs.designMap.says.to', { names: named(ties.to) }) : null,
    ties.from.length > 0 ? t('specs.designMap.says.from', { names: named(ties.from) }) : null,
  ]
  // a line can be a sentence already
  return sentences.filter((s) => !!s).map((s) => s!.replace(/[.\s]+$/u, '')).join('. ')
}
