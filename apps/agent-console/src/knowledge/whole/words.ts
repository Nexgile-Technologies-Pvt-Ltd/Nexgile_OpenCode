/** How the pages of the whole graph (KNW-5) name what is in it. Pure. */
import type { Texts } from '../../i18n/index.ts'
import { visible } from '../../ui/outside.ts'
import { kindName, type Kinds, linkWords } from '../facts.ts'
import type { Scene, SceneCircle, SceneLine } from './scene.ts'

const number = ({ language }: Texts, value: number): string => new Intl.NumberFormat(language).format(value)
export const thingsText = (texts: Texts, count: number): string => texts.t('bases.whole.things', { count, number: number(texts, count) })
export const factsText = (texts: Texts, count: number): string => texts.t('bases.facts.count', { count, number: number(texts, count) })

/** What a circle or a line is, in a few words each: its name, and how much is in it. */
export function aboutOf(texts: Texts, map: Kinds, one: SceneCircle | SceneLine, scene?: Scene): string[] {
  if ('key' in one) {
    const [from, to] = [scene?.byPlace.get(one.from), scene?.byPlace.get(one.to)]
    return [`${from?.title ?? ''} ${one.words} ${to?.title ?? ''}`, factsText(texts, one.facts)]
  }
  const facts = factsText(texts, one.facts)
  if (one.what === 'thing') return [one.title, kindName(map, one.kind), facts]
  return [one.title, ...(one.what === 'kind' ? [] : [kindName(map, one.kind)]), thingsText(texts, one.things), facts]
}
