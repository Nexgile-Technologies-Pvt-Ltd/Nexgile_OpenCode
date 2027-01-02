/** What the documents say about one thing (KBS-9): its picture, and each fact with its words, its document and who has approved it. And how somebody finds a thing. */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { calledIn, type Around, type Fact, type FactsView, kindName, type Linked, linkWords } from '../facts.ts'
import { makerName, type OneBase, quotedList } from '../words.ts'
import { useAct } from './act.tsx'
import { FactSourceLink, Sentence } from './fact-parts.tsx'
import { FactsPicture } from './FactsPicture.tsx'
import { NotAsked } from './NotAsked.tsx'

/** Most bases know no system, so its words and its tables come when one does. */
const IN_SYSTEMS = { path: 'knowledge-bases/in-systems', load: async () => (await withLateTexts(import('./InSystems.tsx'), 'bases', 'bases.facts', 'bases.map', 'files', 'inbox.files', 'inbox.values')).InSystems }

interface AroundProps {
  area: string
  base: OneBase
  view: FactsView
  thing: string
  /** Of the answer that is shown beside it. */
  way: readonly Linked[]
  /** The area has the map of the company, so a customer in the facts can have a record in a system. */
  hasMap: boolean
  onPress(thing: string): void
}

export function AroundThing({ area, base, view, thing, way, hasMap, onPress }: AroundProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const params = { area, base: base.id }
  const known = useAnswer('knowledge_facts.around', { params: { ...params, thing } })
  const [out, setOut] = useState<Fact | null>(null)
  const id = useId()
  const { data, error } = known
  // so it is with a thing whose last fact somebody has just taken out, too, and for an address that somebody has written by hand
  const isGone = error !== null && ['not_found', 'bad_request'].includes(error.code)
  const act = useAct<Pick<Around, 'facts'>>({ ...known, data: isGone ? { facts: [] } : data, at: known.heardAt })
  const missing = useMemo(() => (data ? data.counts.map((one) => ({ ...one, rest: one.count - data.facts.filter(({ link, from }) => link === one.link && (from.id !== data.thing.id) === one.isBack).length })).filter(({ rest }) => rest > 0) : []), [data])
  if (!data && !isGone) return error ? <Failed error={error} /> : <Waiting />
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const decide = (fact: Fact, was: 'approved' | 'refused', is: 'approved' | 'refused'): void =>
    void act.run(() => client('knowledge_facts.decide', { params, body: { facts: [fact.id], was, is } }), {
      isDone: ({ facts }) => facts.some((one) => one.id === fact.id) === (is === 'approved'), said: t(is === 'approved' ? 'bases.facts.undone' : 'bases.facts.takenOut'), onDone: () => setOut(is === 'approved' ? null : fact),
    })
  const takenOut = out && (
    <Notice kind="good">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 wrap-anywhere">
          {t('bases.facts.takenOut')}: <Sentence map={view} fact={out} />
        </p>
        <Button disabled={act.isBusy} onClick={() => decide(out, 'refused', 'approved')}>
          {t('bases.facts.undo')}
        </Button>
      </div>
    </Notice>
  )
  if (!data) {
    return (
      <div className="space-y-3">
        {act.trouble}
        {takenOut}
        <Notice>{t('bases.facts.thing.gone')}</Notice>
      </div>
    )
  }
  return (
    <div className="min-w-0 space-y-3">
      <FactsPicture map={view} centre={data.thing} around={data.facts} way={way} more={missing.reduce((sum, { rest }) => sum + rest, 0)} onPress={onPress} />
      <section aria-labelledby={id} data-around={data.thing.id}>
        <h2 id={id} className="text-label-lg font-semibold wrap-anywhere">
          {t('bases.facts.about', { thing: calledIn(view, data.thing) })}
        </h2>
        {data.thing.also.length > 0 && <p className="text-label text-secondary wrap-anywhere">{t('bases.facts.also', { names: quotedList(texts, data.thing.also) })}</p>}
        <div className="mt-2 space-y-3">
          <NotAsked sources={data.notAsked} />
          {data.facts.length === 0 && <p className="text-label text-secondary">{t('bases.facts.about.none')}</p>}
          {act.trouble}
          {takenOut}
          <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
            {data.facts.map((fact) => (
              <li key={fact.id} data-fact={fact.id} className="flex flex-col items-start gap-x-4 gap-y-2 px-4 py-3 text-label sm:flex-row sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p id={`around-${fact.id}`} className="wrap-anywhere">
                    <Sentence map={view} fact={fact} onPress={(other) => other !== data.thing.id && onPress(other)} /> {fact.contradicts && <Pill tone="bad">{t('bases.facts.contradicts')}</Pill>}
                  </p>
                  <p dir="auto" className="text-secondary wrap-anywhere">
                    {t('bases.quoted', { name: visible(fact.words) })}
                  </p>
                  <p className="wrap-anywhere">
                    <FactSourceLink area={area} base={base} version={view.version} fact={fact} />
                    {fact.decided && <span className="text-secondary"> · {t(fact.decided.byRule ? 'bases.facts.byRule' : 'bases.facts.byPerson', { name: makerName(texts, fact.decided.by) })}</span>}
                  </p>
                </div>
                {view.may.decide && (
                  <Button className="shrink-0" disabled={act.isBusy} aria-describedby={`around-${fact.id}`} onClick={() => decide(fact, 'approved', 'refused')}>
                    {t('bases.facts.takeOut')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {(missing.length > 0 || data.drafts > 0) && (
            <ul className="space-y-1 text-label text-secondary">
              {missing.map(({ link, isBack, rest }) => (
                <li key={`${link} ${isBack}`}>{t('bases.facts.rest', { number: number(rest), link: linkWords(view, link, isBack) })}</li>
              ))}
              {data.drafts > 0 && <li>{t('bases.facts.rest.drafts', { count: data.drafts })}</li>}
            </ul>
          )}
        </div>
      </section>
      {hasMap && <OfTheMap area={area} base={base} thing={thing} />}
    </div>
  )
}

/** Only a base that has things of the map knows systems that could have a record of this one. */
function OfTheMap(props: { area: string; base: OneBase; thing: string }) {
  const { data } = useAnswer('knowledge_records.view', { params: { area: props.area, base: props.base.id } })
  return data !== undefined && data.kinds.length > 0 && <OpenPage page={IN_SYSTEMS} {...props} />
}

/** So many names are in the list at once. Whoever looks for another one writes more of it. */
const FOUND = 20
/** A name is asked for when nobody has written for this long. */
const REST_MS = 250

export function FindThing({ area, base, view, isOpen, onChoose }: { area: string; base: string; view: FactsView; /** Nothing is chosen yet, so the first names are shown. */ isOpen: boolean; onChoose(thing: string): void }) {
  const { t } = useTexts()
  const [written, setWritten] = useState('')
  const [search, setSearch] = useState('')
  const [isChosen, setChosen] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSearch(written.trim()), REST_MS)
    return () => clearTimeout(timer)
  }, [written])
  const { data, error } = useAnswer('knowledge_facts.things', { params: { area, base }, query: { limit: FOUND, ...(search !== '' && { search }) } })
  const last = useRef(data)
  if (data) last.current = data
  const found = last.current
  const isShown = isOpen || (search !== '' && !isChosen)
  useHeard(() => (isShown && data && search !== '' ? (data.things.length === 0 ? t('bases.facts.find.none') : t('shell.list.shows', { count: data.things.length })) : null), { when: `${search} ${data === undefined}` })
  return (
    <div className="mb-3">
      <label className="block text-label sm:max-w-100">
        <span className="mb-1 block text-secondary">{t('bases.facts.find')}</span>
        <input
          type="search"
          value={written}
          maxLength={200}
          onChange={({ target }) => {
            setWritten(target.value)
            setChosen(false)
          }}
          className={FIELD}
        />
      </label>
      {isShown && error && !found && <ErrorNotice error={error} />}
      {isShown && found && (
        <div className="mt-2">
          {found.things.length === 0 ? (
            <p className="text-label text-secondary">{t('bases.facts.find.none')}</p>
          ) : (
            <ul aria-label={t('bases.facts.found.things')} className="flex flex-wrap gap-2">
              {found.things.map((thing) => (
                <li key={thing.id} className="max-w-full">
                  <Button
                    onClick={() => {
                      setChosen(true)
                      onChoose(thing.id)
                    }}
                  >
                    <span className="min-w-0 text-start">
                      <bdi>{visible(thing.name)}</bdi> <span className="font-normal text-secondary">{kindName(view, thing.kind)}</span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {found.next !== null && <p className="mt-2 text-label text-secondary">{t('bases.facts.find.more')}</p>}
        </div>
      )}
    </div>
  )
}
