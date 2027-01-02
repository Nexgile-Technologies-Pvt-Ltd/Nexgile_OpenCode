/** What is different between two versions of a table (FLW-4), in the sentences of the comparison of two versions of a project: row by row. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import type { Rule } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioChange } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { LINK } from '../changes/parts'
import { placesOf } from '../changes/places'
import { sentenceOf, type Sentence } from '../changes/sentences'
import { useFirstNew } from '../first-new'
import { pathOfRule } from '../tables/rule-file'
import { numbersOf, rowWords } from '../tables/table-words'
import { differenceWords } from './library-words'

/** Rows and columns whose sentences are drawn at once. */
const FIRST = 20

/** What each project says for itself is no difference between two versions. */
function versionOf(rule: Rule, alike: Rule) {
  const { state, owner, source, valid } = alike
  const { approved: _, version: __, ...said } = rule
  const { package: open } = readPackage(new Map([[pathOfRule(alike.id), new TextEncoder().encode(JSON.stringify({ ...said, id: alike.id, state, owner, source, valid }))]]))
  return { model: open.model, files: open.files, broken: open.broken }
}

export interface DifferentPlace {
  /** "Row 3 (key-account)", "Column Points". Null: the table itself. */
  place: string | null
  lines: Array<{ inside: string; sentence: Sentence }>
}

/** Where a change is, by the number of its row and the title of its column, as the table shows them. */
function placeOf(t: Parameters<typeof sentenceOf>[1], before: Rule, after: Rule) {
  const [was, is] = [numbersOf(before.table!.rows), numbersOf(after.table!.rows)]
  const titleOf = (name: string) => written([after, before].flatMap(({ input, output }) => [input.properties[name], output.properties[name]]).find((schema) => schema !== undefined)?.title ?? name)
  return (change: StudioChange): string[] => {
    const [first, second] = change.inside
    if (first?.what === 'row') return [rowWords(t, is.has(first.id!) ? is : was, first.id!), ...(second?.what === 'field' ? [titleOf(second.id!)] : [])]
    const others = placesOf(change, t).slice(1)
    if ((first?.what === 'input' || first?.what === 'output') && second?.what === 'field') return [t('studio.tableLibrary.difference.column', { name: written(second.title ?? second.id ?? '') }), ...others.slice(2)]
    return others
  }
}

export function differentPlaces(t: Parameters<typeof sentenceOf>[1], before: Rule, after: Rule): DifferentPlace[] {
  const { changes } = describeChanges(versionOf(before, after), versionOf(after, after))
  const places = new Map<string | null, DifferentPlace>()
  const whereIs = placeOf(t, before, after)
  for (const change of changes) {
    const one = { ...change, title: change.title ?? change.id } as unknown as StudioChange
    const [place = null, ...inside] = whereIs(one)
    const found = places.get(place) ?? { place, lines: [] }
    places.set(place, found)
    found.lines.push({ inside: inside.join(' › '), sentence: sentenceOf(one, t, 'action') })
  }
  return [...places.values()]
}

export function Differences({ before, after }: { before: Rule; after: Rule }) {
  const { t } = useTranslation()
  const places = useMemo(() => differentPlaces(t, before, after), [t, before, after])
  const [most, setMost] = useMoreLines(FIRST)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  const hidden = places.length - most
  const words = differenceWords(t, before, after)
  return (
    <div className="flex min-w-0 flex-col gap-2" data-library-differences={places.length}>
      <p className="text-label font-medium" data-library-difference-words="">{words || t('studio.tableLibrary.difference.none')}</p>
      {places.length > 0 && (
        <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border px-3">
          {places.slice(0, most).map(({ place, lines }) => (
            <li key={place ?? ''} className="flex min-w-0 flex-col gap-1 py-2.5" data-library-different={place ?? ''}>
              {place !== null && <p className="text-label-sm font-semibold wrap-anywhere"><bdi>{place}</bdi></p>}
              <ul role="list" className="flex min-w-0 flex-col gap-1">
                {lines.map(({ inside, sentence: { pieces, below } }, index) => (
                  <li key={index} className="min-w-0 text-label-sm wrap-anywhere">
                    {inside !== '' && <span className="text-secondary"><bdi>{inside}</bdi>: </span>}
                    {pieces.map(({ text, value }, at) => (value === undefined ? <span key={at}>{text}</span> : <bdi key={at} className="font-semibold">{text}</bdi>))}
                    {below && (below.words
                      ? <span className="block border-s-2 border-border ps-3">{below.words.map(({ kind, text }, at) => (kind === 'added' ? <ins key={at}>{text}</ins> : kind === 'removed' ? <del key={at}>{text}</del> : <span key={at}>{kind === 'gap' ? ' … ' : text}</span>))}</span>
                      : [['before', below.before], ['after', below.after]].map(([side, text]) => text !== undefined && <span key={side} className="block border-s-2 border-border ps-3 whitespace-pre-wrap"><span className="text-secondary">{t(side === 'before' ? 'studio.changes.text.before' : 'studio.changes.text.after')}: </span>{text}</span>))}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + FIRST * 5))} className={`${LINK} min-h-8 self-start px-1`} data-library-more-differences="">{t('studio.tableLibrary.difference.more', { count: hidden, number: formatNumber(hidden) })}</button>}
    </div>
  )
}
