/**
 * The kinds of personal data of an area, what happens with each of them and where, and the list of what stays readable. Kinds with the same
 * rules stand in one line, and what only goes through stands at the end: an area that hides nothing has one line and not nineteen.
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useState } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import type { TextKey } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Said } from '../ui/Voice.tsx'
import { BY_CHOICE, type Content, type Kind, kindsInWords, PERSONAL, type Place, type Rule } from './kinds.ts'
import { type FromOrganization, fromOf, OfOrganization } from './organization.tsx'

export const keysOf = <K extends string>(value: Record<K, unknown>): K[] => Object.keys(value) as K[]

/** What only the small models find. */
export const BY_MEANING: readonly Kind[] = ['name', 'address', 'user_name', 'town', 'country', 'region', 'organisation', 'job']

/** What is hidden in some texts only has the look of `ask`: it goes on somewhere. */
const LOOKS: Record<Rule, string> = {
  hide: 'bg-destructive-tint text-destructive',
  refuse: 'bg-destructive-tint text-destructive',
  ask: 'bg-info-tint text-info',
  note: 'bg-fill-selected',
  let_through: 'text-secondary',
}

const STRICTEST_FIRST: readonly Rule[] = ['refuse', 'hide', 'ask', 'note', 'let_through']

export interface Line {
  kinds: Kind[]
  /** Each rule with its places, those that the organisation asks for apart. Where a kind only goes through is left out, unless it does so everywhere. */
  rules: Array<{ rule: Rule; at: Place[]; isOfOrganization: boolean }>
}
/** The kinds that the page names: those that an area asks for one by one only where it does something with them. */
export const kindsShown = (places: Content['places']): readonly Kind[] => [...PERSONAL, ...BY_CHOICE.filter((kind) => keysOf<Place>(places).some((place) => places[place][kind] !== 'let_through'))]
const SAID = { date: { whole: null, year: 'content.hiddenAs.date.year.said', moved: 'content.hiddenAs.date.moved.said' }, link: { whole: null, person: 'content.hiddenAs.link.person.said' } } as const
/** What a model still reads of a hidden date or link, where the area hides some. */
export const hiddenHow = ({ places, hiddenAs }: Pick<Content, 'places' | 'hiddenAs'>): Array<{ kind: 'date' | 'link'; said: TextKey }> =>
  ([['date', SAID.date[hiddenAs.date]], ['link', SAID.link[hiddenAs.link]]] as const).flatMap(([kind, said]) =>
    said !== null && keysOf<Place>(places).some((place) => !['let_through', 'note'].includes(places[place][kind])) ? [{ kind, said }] : [])

/** Kinds with the same rules are one line. Those that go through everywhere are the last one. */
export function linesOf(places: Content['places'], from: FromOrganization, kinds: readonly Kind[] = kindsShown(places)): Line[] {
  const all = keysOf<Place>(places)
  const isOf = (place: Place, kind: Kind): boolean => from.has(`places.${place}.${kind}`)
  const lines = [...Map.groupBy(kinds, (kind) => all.map((place) => `${places[place][kind]}/${isOf(place, kind)}`).join())].map(([, same]): Line => ({
    kinds: same,
    rules: [...Map.groupBy(all, (place) => `${places[place][same[0]!]}/${isOf(place, same[0]!)}`)]
      .map(([, at]) => ({ rule: places[at[0]!][same[0]!], at, isOfOrganization: isOf(at[0]!, same[0]!) }))
      .filter(({ rule, at }) => rule !== 'let_through' || at.length === all.length)
      .toSorted((a, b) => STRICTEST_FIRST.indexOf(a.rule) - STRICTEST_FIRST.indexOf(b.rule)),
  }))
  const isQuiet = ({ rules }: Line) => rules[0]!.rule === 'let_through'
  return [...lines.filter((line) => !isQuiet(line)), ...lines.filter(isQuiet)]
}

const wordsOf = (rule: Rule, at: readonly Place[], all: number) => {
  if (rule === 'hide' && at.length === all) return 'content.everywhere.hide'
  return rule === 'hide' && at.length === 1 && at[0] === 'to_model' ? 'content.hiddenFromModels' : (`content.rule.${rule}` as const)
}

export function PersonalData({ places, namesNotPossible, shownToPeople, notKept, hiddenAs, organization }: Content) {
  const texts = useTexts()
  const { t, language } = texts
  const placesOf = (at: readonly Place[]) => new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(at.map((place) => t(`content.at.${place}`)))
  const lines = linesOf(places, fromOf({ organization }))
  const count = keysOf<Place>(places).length
  const isInPart = lines.some(({ rules }) => rules.reduce((sum, { at }) => sum + at.length, 0) < count)
  const missing = namesNotPossible === null ? [] : BY_MEANING.filter((kind) => keysOf<Place>(places).some((place) => places[place][kind] !== 'let_through'))
  const isHidden = (kind: Kind) => keysOf<Place>(places).some((place) => places[place][kind] === 'hide')
  const hides = shownToPeople.filter((kind) => kind === 'opened' || (isHidden(kind) && !notKept.includes(kind)))
  const gone = notKept.filter(isHidden)
  return (
    <>
      {namesNotPossible !== null && (
        <Notice kind="bad" title={t('content.notPossible', { kinds: kindsInWords(texts, missing) })}>
          <p>{t(`content.notPossible.${namesNotPossible}`)}</p>
          <p>{t('content.notPossible.then')}</p>
        </Notice>
      )}
      <div className="@container mt-4 rounded-lg border bg-paper">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 pt-3">
          <h3 id="personal" className="font-medium">
            {t('content.personal')}
          </h3>
          <p className="text-label text-secondary">{t('content.personal.count', { count: kindsShown(places).length })}</p>
        </div>
        {/* where there is no room for three columns, such as on a phone, the lines stand below each other, and the roles say that it is a table all the same */}
        <table role="table" aria-labelledby="personal" className="mt-1 w-full border-collapse text-start @max-xl:block">
          <thead role="rowgroup" className="@max-xl:sr-only">
            <tr role="row" className="text-label text-secondary">
              {(['kind', 'where', 'what'] as const).map((column) => (
                <th key={column} role="columnheader" scope="col" className="border-0 px-4 py-1.5 text-start font-normal">
                  {t(`content.column.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="@max-xl:block">
            {lines.map(({ kinds, rules }) =>
              rules.map(({ rule, at, isOfOrganization }, index) => (
                <tr key={`${kinds[0]}/${rule}/${isOfOrganization}`} role="row" className={`@max-xl:block @max-xl:px-4 @max-xl:py-2 ${index === 0 ? 'border-t border-subtle' : '@max-xl:pt-0'}`}>
                  {index === 0 && (
                    <th role="rowheader" scope="rowgroup" rowSpan={rules.length} className="min-w-0 border-0 px-4 py-2 text-start align-top font-normal wrap-anywhere @max-xl:block @max-xl:p-0">
                      {kindsInWords(texts, kinds, true)}
                    </th>
                  )}
                  <td role="cell" className="border-0 px-4 py-2 align-top text-secondary @xl:w-40 @4xl:w-52 @max-xl:inline @max-xl:p-0 @max-xl:pe-2">
                    {at.length === count ? t('content.allTexts') : placesOf(at)}
                  </td>
                  <td role="cell" className="border-0 px-4 py-2 align-top @max-xl:inline-block @max-xl:p-0 @xl:w-40 @4xl:w-52">
                    <span className={`inline-block rounded-md px-2 py-0.5 text-label font-medium ${rule === 'hide' && at.length < count ? LOOKS.ask : LOOKS[rule]}`}>{t(wordsOf(rule, at, count))}</span>
                    {isOfOrganization && (
                      <>
                        {' '}
                        <OfOrganization />
                      </>
                    )}
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
      {isInPart && <p className="mt-3 text-secondary">{t('content.elsewhere')}</p>}
      {hiddenHow({ places, hiddenAs }).map(({ kind, said }) => (
        <p key={kind} className="mt-3 text-secondary" data-hidden-as={`${kind} ${hiddenAs[kind]}`}>
          {t(said)} {organization?.from.includes(`hiddenAs.${kind}`) && <OfOrganization />}
        </p>
      ))}
      {gone.length > 0 && (
        <p className="mt-3 text-secondary" data-not-kept={gone.join(' ')}>
          {t('content.readable.notKept', { kinds: kindsInWords(texts, gone) })} {gone.some((kind) => organization?.from.includes(`notKept.${kind}`)) && <OfOrganization />}
        </p>
      )}
      {hides.length > 0 && <p className="mt-3 text-secondary">{t('content.shownToPeople', { kinds: kindsInWords(texts, hides) })}</p>}
    </>
  )
}

/** So many of the list at first, and so many more with each press. */
const FIRST = 20
const MORE = 200

/** The company, its products and its own people. The organisation can leave out what the area lets stay (`OrganizationNote`). */
export function StaysReadable({ readable, organization }: Pick<Content, 'readable' | 'organization'>) {
  const { t, language } = useTexts()
  const [search, setSearch] = useState('')
  const [most, setMost] = useMoreLines(FIRST)
  const words = lookedFor(search.trim())
  const found = words === '' ? readable : readable.filter((entry) => lookedFor(entry).includes(words))
  const shown = found.length <= most + 2 ? found : found.slice(0, most)
  return (
    <section aria-labelledby="readable" className="mt-4">
      <h3 id="readable" className="mb-1 font-medium">
        {t('content.readable')}
      </h3>
      <p className="mb-2 text-secondary">{t(readable.length > 0 ? 'content.readable.why' : organization?.leftOut.readable.length ? 'content.organization.readable.none' : 'content.readable.none')}</p>
      {readable.length > FIRST && (
        <label className="mb-2 block text-label">
          <span className="mb-1 block text-secondary">{t('content.readable.search')}</span>
          <input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setMost(FIRST)
            }}
            className="min-h-8 w-full max-w-sm rounded-md border border-control bg-paper px-2 pointer-coarse:min-h-11"
          />
        </label>
      )}
      {readable.length > 0 && (
        <>
          <Said className="mb-1 text-label text-secondary">{t(found.length === 0 ? 'content.readable.nothing' : 'content.readable.count', { count: found.length })}</Said>
          <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
            {shown.map((entry) => (
              <li key={entry} className="px-4 py-1.5 break-words">
                <bdi>{visible(entry)}</bdi>
              </li>
            ))}
          </ul>
          {shown.length < found.length && (
            <Button className="mt-2" onClick={() => setMost(most + MORE)}>
              {t('content.readable.more', { count: Math.min(MORE, found.length - shown.length) })}
            </Button>
          )}
        </>
      )}
    </section>
  )
}
