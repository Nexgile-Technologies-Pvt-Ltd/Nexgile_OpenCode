/** What agents have promised by a day, the nearest day in front. Whoever looks says that it is kept, that it promises nothing, or that another system does it. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { type ActWords, useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { dateIn, fullDayIn, momentIn } from '../../ui/time.ts'
import { isTooSoon } from '../../ui/too-soon.ts'
import { type Asked, askedOf, LISTS, pathToPromises, type Promised, type Which } from '../asked.ts'

type State = Promised['state']
const WORDS: ActWords = { unsure: 'promises.unsure', refused: (error) => <ErrorWords error={error} /> }
const LINK = 'underline underline-offset-2'

export function PromiseList({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { address, client } = useConsole()
  usePlace()
  const { list, after } = askedOf(address.query())
  const known = useAnswer('promises.list', { params: { area: area.id }, query: { list, ...(after && { after }) } })
  const act = useActWith(known, WORDS)
  /** What this person has pressed on stays in its place, with the way back. `away`: what it is when it stands in this list no more. */
  const [pressed, setPressed] = useState<{ of: string; all: ReadonlyArray<{ one: Promised; index: number; away: State }> }>({ of: '', all: [] })
  const last = useRef<string | null>(null)
  const { data } = known
  const page = `${list} ${after}`
  const mine = pressed.of === page ? pressed.all : []
  const number = (of: number): string => new Intl.NumberFormat(language).format(of)
  const go = (to: Partial<Asked>): void => address.go(pathToPromises(area.id, { list, ...to }))
  const mayDecide = area.roles.includes('operator')

  const rows = (data?.promises ?? []).filter(({ id }) => !mine.some(({ one }) => one.id === id))
  const pressedOn = (of: string) => mine.find(({ one: { id } }) => id === of)
  /** What the Runtime says, and never what was pressed a moment ago: nobody knows yet whether that is done. */
  const stateOf = ({ id, state }: Promised): State => data?.promises.find((one) => one.id === id)?.state ?? pressedOn(id)?.away ?? state
  for (const { one, index } of mine.toSorted((a, b) => a.index - b.index)) rows.splice(Math.min(index, rows.length), 0, data?.promises.find(({ id }) => id === one.id) ?? one)
  const say = (one: Promised, state: State): void => {
    last.current = one.id
    const index = pressedOn(one.id)?.index ?? rows.findIndex(({ id }) => id === one.id)
    const away = list === 'over' ? 'open' : state === 'open' ? stateOf(one) : state
    setPressed({ of: page, all: [...mine.filter(({ one: { id } }) => id !== one.id), { one, index, away }] })
    void act.run(() => client('promises.decide', { params: { area: area.id, promise: one.id }, body: { state } }), {
      isDone: ({ promises }) => promises.some(({ id }) => id === one.id) === ((list === 'over') !== (state === 'open')),
      said: state === 'open' ? t('promises.said.open') : t(`promises.is.${state}`, { workflow: one.run.workflow }),
    })
  }
  const nothing = nothingOn(t, after, t(`promises.empty.${list}`))
  return (
    <Page title={t('promises.title')}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('promises.explained')}</p>
      <KnownPart known={known}>
        {data && data.late > 0 && <div className="mb-4 max-w-4xl"><Notice kind="bad" title={t('promises.late.some', { count: data.late, number: number(data.late) })} data-late={String(data.late)} /></div>}
      </KnownPart>
      <div className="mb-4">
        <Segments<Which>
          label={t('promises.which')} field="list" chosen={list} onChoose={(to) => go({ list: to })}
          options={LISTS.map((id) => ({ id, name: id === 'nobody' && data ? t('promises.which.nobody.count', { number: number(data.nobody) }) : t(`promises.which.${id}`) }))}
        />
      </div>
      <KnownPart known={known} isSecond>
        {data && rows.length === 0 && <Notice>{nothing}</Notice>}
        {data && rows.length > 0 && (
          <div className="max-w-4xl">
            <ul className="divide-y border-y" aria-label={t('promises.title')}>
              {rows.map((one) => (
                <li key={one.id} className="py-4" data-promise={one.id} data-late={one.isLate ? '' : undefined}>
                  <What area={area} one={one} today={data.today} isOpen={stateOf(one) === 'open'} />
                  {mayDecide && (
                    <div className="mt-3">
                      <Lingers isShown={stateOf(one) === 'open'}>
                        <div className="flex flex-wrap gap-2">
                          {(['kept', 'none', 'elsewhere'] as const).map((state) => (
                            <After key={state} autoFocus={state === 'kept' && last.current === one.id} isBusy={act.isBusy} label={`${t(`promises.${state}`)}: ${nameOf(one)}`} press={() => say(one, state)}>{t(`promises.${state}`)}</After>
                          ))}
                        </div>
                      </Lingers>
                      <Lingers isShown={stateOf(one) !== 'open'}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          <span className="text-label">{stateOf(one) !== 'open' && t(`promises.is.${stateOf(one) as Exclude<State, 'open'>}`, { workflow: one.run.workflow })}</span>
                          <After autoFocus={last.current === one.id} isBusy={act.isBusy} label={`${t('promises.undo')}: ${nameOf(one)}`} press={() => say(one, 'open')}>{t('promises.undo')}</After>
                        </div>
                      </Lingers>
                      {last.current === one.id && act.trouble}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {mayDecide && list !== 'over' && <p className="mt-3 text-label text-secondary">{t('promises.elsewhere.hint')}</p>}
          </div>
        )}
        {data && (
          <ListPages
            label={t('promises.pages')}
            back={after ? { text: t('promises.toBegin'), go: () => go({}) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ after: data.next! }) }}
          />
        )}
      </KnownPart>
    </Page>
  )

  function nameOf({ what, due, sentence }: Promised): string {
    return `${t(`promises.by.${what}`, { day: fullDayIn(language, due) })}${sentence === null ? '' : `, ${visible(sentence)}`}`
  }
}

/** What was promised, to be done by when, and what has happened since. */
function What({ area, one, today, isOpen }: { area: AreaOfMe; one: Promised; today: string; isOpen: boolean }) {
  const { t, language } = useTexts()
  const { what, due, isLate, saysDay, madeAt, action, run, done, openRun, state, decidedBy, decidedAt } = one
  const day = dateIn(language, Date.parse(madeAt))
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="font-medium">{t(`promises.by.${what}`, { day: fullDayIn(language, due) })}</h2>
        {isOpen && isLate && <Pill tone="bad">{t('promises.late')}</Pill>}
        {isOpen && due === today && <Pill tone="info">{t('promises.today')}</Pill>}
      </div>
      <Words one={one} />
      {!saysDay && <p className="mt-1 text-label text-secondary">{t('promises.noDay')}</p>}
      <p className="mt-1 text-label text-secondary">
        {action === null ? t('promises.made.answer', { day }) : t('promises.made.action', { day, action })} · <bdi>{run.package}.{run.workflow}</bdi> · <Link to={areaPath(area.id, 'runs', run.id)} className={LINK}>{t('promises.run')}</Link>
      </p>
      {state === 'open' && done && (
        <p className="mt-1 text-label">{t('promises.done', { action: done.action, day: dateIn(language, Date.parse(done.at)) })}{done.run !== run.id && <> · <Link to={areaPath(area.id, 'runs', done.run)} className={LINK}>{t('promises.toRun')}</Link></>}</p>
      )}
      {state === 'open' && openRun !== null && <p className="mt-1 text-label">{t('promises.open')} <Link to={areaPath(area.id, 'runs', openRun)} className={LINK}>{t('promises.toRun')}</Link></p>}
      {state !== 'open' && !isOpen && decidedBy && decidedAt && <p className="mt-1 text-label text-secondary">{t('promises.decided', { who: decidedBy.name === null ? t('shell.somebody') : visible(decidedBy.name), at: momentIn(language, Date.parse(decidedAt)) })}</p>}
    </>
  )
}

/** The sentence, or why nobody here can read it. */
function Words({ one: { sentence, words, person } }: { one: Pick<Promised, 'sentence' | 'words' | 'person'> }) {
  const { t } = useTexts()
  if (sentence !== null) return <blockquote className="mt-1 break-words"><bdi>{t('runs.quoted', { text: visible(sentence) })}</bdi></blockquote>
  return <p className="mt-1">{words === 'hidden' ? t('promises.hidden') : words === 'shown' ? t('promises.gone') : person?.name ? t('promises.others', { name: visible(person.name) }) : t('promises.others.somebody')}</p>
}

/** A button that takes the place of another one: the second press of a double click was for that one. */
function After({ autoFocus, isBusy, label, press, children }: { autoFocus: boolean; isBusy: boolean; label: string; press(): void; children: ReactNode }) {
  const cameAt = useRef(Infinity)
  useEffect(() => {
    cameAt.current = performance.now()
  }, [])
  return <Button autoFocus={autoFocus} aria-disabled={isBusy} aria-label={label} onClick={() => void (isBusy || isTooSoon(cameAt.current) || press())}>{children}</Button>
}
