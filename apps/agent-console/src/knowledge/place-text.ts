import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** `Page 4` and `Line 12` are words of the Runtime, and a chapter has its own. */
export function placeText({ t }: Pick<Texts, 't'>, place: string): string {
  const [, from, to] = /^Pages (\d+) to (\d+)$/.exec(place) ?? []
  if (to !== undefined) return t('bases.place.pages', { from: from!, to })
  const [, what, number] = /^(Page|Line) (\d+)$/.exec(place) ?? []
  return what === undefined ? visible(place) : t(what === 'Page' ? 'bases.place.page' : 'bases.place.line', { number: number! })
}
