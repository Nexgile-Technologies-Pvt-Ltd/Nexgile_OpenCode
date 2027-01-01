/** Two names that can mean the same thing (KBS-9): a person says it with one press, and can take it back at any time. */
import { useEffect, useId, useState } from 'react'
import type { Client } from '../../api/client.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dateIn } from '../../ui/time.ts'
import { factsPath } from '../address.ts'
import { type FactsView, kindName, type NamePair } from '../facts.ts'
import { makerName, type OneBase, quotedList } from '../words.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { BackToFacts, Quoted, ThingName, useFacts } from './fact-parts.tsx'

type State = NamePair['state']
interface Decided {
  pair: NamePair
  is: Exclude<State, 'open'>
}

const send = (client: Client, params: { area: string; base: string }, { one, two }: NamePair, was: State, is: State) => client('knowledge_facts.decide_pair', { params, body: { one: one.id, two: two.id, was, is } })
const isPair = (a: NamePair, b: NamePair): boolean => a.one.id === b.one.id && a.two.id === b.two.id

interface NextProps {
  area: string
  base: OneBase
  view: FactsView
  onPress(thing: string): void
  /** Something is called otherwise from now on. */
  onDecided(): void
}

/** The next one that nobody has decided, beside the question. */
export function NextPair({ area, base, view, onPress, onDecided }: NextProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const params = { area, base: base.id }
  const known = useAnswer('knowledge_facts.pairs', { params, query: { limit: 1 } })
  const act = useAct(known)
  const [last, setLast] = useState<Decided | null>(null)
  const id = useId()
  const pair = known.data?.pairs[0]
  // somebody else was faster, so what stands around it is old too
  useEffect(() => void (act.refused && onDecided()), [act.refused])
  if (!view.may.decide || (!pair && !last && !act.trouble)) return null
  const names = ({ one, two }: NamePair): string => quotedList(texts, [one.name, two.name])
  const decide = (which: NamePair, is: Decided['is']): void =>
    void act.run(() => send(client, params, which, 'open', is), {
      isDone: ({ pairs }) => !pairs.some((other) => isPair(other, which)), said: t(`bases.facts.said.${is}`, { names: names(which) }),
      onDone() {
        setLast({ pair: which, is })
        onDecided()
      },
    })
  const undo = ({ pair: which, is }: Decided): void =>
    void act.run(() => send(client, params, which, is, 'open'), {
      isDone: ({ pairs }) => pairs.some((other) => isPair(other, which)), said: t('bases.facts.undone'),
      onDone() {
        setLast(null)
        onDecided()
      },
    })
  return (
    <section aria-labelledby={id} data-same-names="" className="space-y-3 rounded-lg border bg-paper p-4 text-label">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="font-semibold">
          {t('bases.facts.same.title')}
        </h2>
        {known.data && known.data.count > 0 && <Pill tone="info">{t('bases.facts.same.count', { count: known.data.count, number: new Intl.NumberFormat(language).format(known.data.count) })}</Pill>}
      </div>
      {pair && (
        <>
          <BothNames view={view} pair={pair} onPress={onPress} />
          <div className="flex flex-wrap gap-2">
            <Button look="main" disabled={act.isBusy} onClick={() => decide(pair, 'same')}>
              {t('bases.facts.same.yes')}
            </Button>
            <Button disabled={act.isBusy} onClick={() => decide(pair, 'two')}>
              {t('bases.facts.same.no')}
            </Button>
          </div>
        </>
      )}
      {last && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-3">
          <p className="min-w-0 wrap-anywhere">{t(`bases.facts.said.${last.is}`, { names: names(last.pair) })}</p>
          <Button disabled={act.isBusy} onClick={() => undo(last)}>
            {t('bases.facts.undo')}
          </Button>
        </div>
      )}
      {act.trouble}
      <p>
        <Link to={factsPath(area, base.id, 'names')} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t('bases.facts.same.all')}
        </Link>
      </p>
    </section>
  )
}

/** “Nordwerk” and “Nordwerk GmbH”, and why the page asks. */
function BothNames({ view, pair: { one, two, why }, id, onPress }: { view: FactsView; pair: NamePair; id?: string; onPress?: (thing: string) => void }) {
  const { t } = useTexts()
  return (
    <div className="min-w-0">
      <p id={id} className="wrap-anywhere">
        <Quoted>
          <ThingName map={BARE} thing={{ ...one, kind: '' }} onPress={onPress} />
        </Quoted>{' '}
        {t('bases.facts.same.and')}{' '}
        <Quoted>
          <ThingName map={BARE} thing={{ ...two, kind: '' }} onPress={onPress} />
        </Quoted>
      </p>
      <p className="text-secondary">
        {kindName(view, one.kind)}
        {one.kind !== two.kind && `, ${kindName(view, two.kind)}`} · {t(`bases.facts.same.why.${why}`)}
      </p>
    </div>
  )
}
/** The kind stands below both names. */
const BARE = { kinds: [], links: [] }

const STATES = ['open', 'same', 'two'] as const
const ON_A_PAGE = 50

/** All of them, also those that somebody has decided. */
export function SameNames({ area, base }: OfBase) {
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  usePlace()
  const id = useId()
  const asked = address.query()
  const state: State = STATES.find((one) => one === asked.get('state')) ?? 'open'
  const after = asked.get('after') ?? ''
  const params = { area: area.id, base: base.id }
  const { data: view } = useFacts(area.id, base.id)
  const known = useAnswer('knowledge_facts.pairs', { params, query: { state, limit: ON_A_PAGE, ...(after !== '' && { after }) } })
  const act = useAct(known)
  const { data } = known
  const go = (next: { state?: State; after?: string }): void => address.go(factsPath(area.id, base.id, 'names', { state: (next.state ?? state) === 'open' ? '' : (next.state ?? state), after: next.after ?? '' }))
  const decide = (pair: NamePair, is: State): void =>
    void act.run(() => send(client, params, pair, state, is), { isDone: ({ pairs }) => !pairs.some((one) => isPair(one, pair)), said: is === 'open' ? t('bases.facts.undone') : t(`bases.facts.said.${is}`, { names: quotedList(texts, [pair.one.name, pair.two.name]) }) })
  return (
    <section aria-labelledby={id} className="max-w-3xl">
      <BackToFacts area={area.id} base={base.id} />
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.facts.names')}
      </h2>
      <p className="mb-4 max-w-prose text-label text-secondary">{t('bases.facts.names.about')}</p>
      <div role="group" aria-label={t('bases.facts.names.which')} className="mb-4 flex flex-wrap gap-2">
        {STATES.map((one) => (
          <Button key={one} aria-pressed={one === state} onClick={() => go({ state: one })} className="aria-pressed:border-accent aria-pressed:bg-fill-selected">
            {t(`bases.facts.names.${one}`)}
          </Button>
        ))}
      </div>
      <KnownPart known={known} isSecond>
        {data && view && (
          <>
            {data.pairs.length === 0 && <p className="text-label text-secondary">{nothingOn(t, after, t('bases.facts.names.none'))}</p>}
            {act.trouble && <div className="mb-3">{act.trouble}</div>}
            <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
              {data.pairs.map((pair) => (
                <li key={`${pair.one.id} ${pair.two.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-label">
                  <div className="min-w-0 flex-1 basis-64">
                    <BothNames view={view} pair={pair} id={`${id}-${pair.one.id}-${pair.two.id}`} />
                    {pair.decided && (
                      <p className="text-secondary">
                        {t('bases.facts.names.by', { name: makerName(texts, pair.decided.by) })} · {dateIn(language, Date.parse(pair.decided.at), base.timeZone)}
                      </p>
                    )}
                  </div>
                  {view.may.decide && (
                    <div className="flex flex-wrap gap-2">
                      {state === 'open' ? (
                        <>
                          <Button look="main" disabled={act.isBusy} aria-describedby={`${id}-${pair.one.id}-${pair.two.id}`} onClick={() => decide(pair, 'same')}>
                            {t('bases.facts.same.yes')}
                          </Button>
                          <Button disabled={act.isBusy} aria-describedby={`${id}-${pair.one.id}-${pair.two.id}`} onClick={() => decide(pair, 'two')}>
                            {t('bases.facts.same.no')}
                          </Button>
                        </>
                      ) : (
                        <Button disabled={act.isBusy} aria-describedby={`${id}-${pair.one.id}-${pair.two.id}`} onClick={() => decide(pair, 'open')}>
                          {t('bases.facts.undo')}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <ListPages label={t('bases.facts.pages')} back={after === '' ? null : { text: t('bases.facts.first'), go: () => go({ after: '' }) }} on={data.next === null ? null : { text: t('bases.facts.next'), go: () => go({ after: data.next! }) }} />
          </>
        )}
      </KnownPart>
    </section>
  )
}
