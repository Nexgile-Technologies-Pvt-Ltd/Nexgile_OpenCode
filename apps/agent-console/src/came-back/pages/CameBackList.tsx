/** Mails that agents have sent and that did not arrive, the newest first. Whoever looks says that somebody has seen to it, or that the address is right after all. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { keyNamed } from '../../i18n/index.ts'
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
import { momentIn } from '../../ui/time.ts'
import { isTooSoon } from '../../ui/too-soon.ts'
import { type Asked, askedOf, type LetterBack, LISTS, pathToCameBack, type Which } from '../asked.ts'

type Decision = NonNullable<LetterBack['decision']>
type State = Decision | 'open'
const WORDS: ActWords = { unsure: 'cameBack.unsure', refused: (error) => <ErrorWords error={error} /> }
const LINK = 'underline underline-offset-2'
const stateIn = ({ decision }: LetterBack): State => decision ?? 'open'

export function CameBackList({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { address, client } = useConsole()
  usePlace()
  const { list, after } = askedOf(address.query())
  const known = useAnswer('came_back.list', { params: { area: area.id }, query: { list, ...(after && { after }) } })
  const act = useActWith(known, WORDS)
  /** What this person has pressed on stays in its place, with the way back. `away`: what it is when it stands in this list no more. */
  const [pressed, setPressed] = useState<{ of: string; all: ReadonlyArray<{ one: LetterBack; index: number; away: State }> }>({ of: '', all: [] })
  const last = useRef<string | null>(null)
  const { data } = known
  const page = `${list} ${after}`
  const mine = pressed.of === page ? pressed.all : []
  const number = (count: number): string => new Intl.NumberFormat(language).format(count)
  const go = (to: Partial<Asked>): void => address.go(pathToCameBack(area.id, { list, ...to }))
  /** Why nobody can look, in the words that a run has for the same trouble. */
  const whyNot = (code: string): string => {
    const key = keyNamed(`runs.problem.${code}`)
    return key ? t(key) : visible(code)
  }
  const mayDecide = area.roles.includes('operator') && list !== 'late'

  const rows = (data?.letters ?? []).filter(({ id }) => !mine.some(({ one }) => one.id === id))
  const pressedOn = (that: string) => mine.find(({ one: { id } }) => id === that)
  const inList = (that: string): LetterBack | undefined => data?.letters.find(({ id }) => id === that)
  /** What the Runtime says, and never what was pressed a moment ago: nobody knows yet whether that is done. */
  const stateOf = (one: LetterBack): State => {
    const now = inList(one.id)
    return now ? stateIn(now) : (pressedOn(one.id)?.away ?? stateIn(one))
  }
  for (const { one, index } of mine.toSorted((a, b) => a.index - b.index)) rows.splice(Math.min(index, rows.length), 0, inList(one.id) ?? one)
  const say = (one: LetterBack, state: State): void => {
    last.current = one.id
    const index = pressedOn(one.id)?.index ?? rows.findIndex(({ id }) => id === one.id)
    const away = list === 'over' ? 'open' : state === 'open' ? stateOf(one) : state
    setPressed({ of: page, all: [...mine.filter(({ one: { id } }) => id !== one.id), { one, index, away }] })
    void act.run(() => client('came_back.decide', { params: { area: area.id, letter: one.id }, body: { state } }), {
      isDone: ({ letters }) => letters.some(({ id }) => id === one.id) === ((list === 'over') !== (state === 'open')),
      said: t(`cameBack.is.${state}`),
    })
  }
  return (
    <Page title={t('cameBack.title')}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('cameBack.explained')}</p>
      <KnownPart known={known}>
        {data && data.notAsked.length > 0 && (
          <div className="mb-4 max-w-4xl">
            <Notice title={t('cameBack.notAsked')}>
              <ul className="mt-1 space-y-1">
                {data.notAsked.map(({ connection, why, count }) => (
                  <li key={`${connection} ${why}`} data-not-asked={connection}>{t('cameBack.notAsked.one', { count, number: number(count), connection: visible(connection), why: whyNot(why) })}</li>
                ))}
              </ul>
            </Notice>
          </div>
        )}
      </KnownPart>
      <div className="mb-4">
        <Segments<Which>
          label={t('cameBack.which')} field="list" chosen={list} onChoose={(to) => go({ list: to })}
          options={LISTS.map((id) => ({ id, name: id === 'open' && data ? t('cameBack.which.open.count', { number: number(data.open) }) : t(`cameBack.which.${id}`) }))}
        />
      </div>
      <KnownPart known={known} isSecond>
        {data && rows.length === 0 && <Notice>{nothingOn(t, after, t(`cameBack.empty.${list}`))}</Notice>}
        {data && rows.length > 0 && (
          <div className="max-w-4xl">
            <ul className="divide-y border-y" aria-label={t('cameBack.title')}>
              {rows.map((one) => (
                <li key={one.id} className="py-4" data-letter={one.id}>
                  <What area={area} one={one} isOpen={stateOf(one) === 'open'} />
                  {mayDecide && (
                    <div className="mt-3">
                      <Lingers isShown={stateOf(one) === 'open'}>
                        <div className="flex flex-wrap gap-2">
                          <After autoFocus={last.current === one.id} isBusy={act.isBusy} label={`${t('cameBack.done')}: ${nameOf(one)}`} press={() => say(one, 'done')}>{t('cameBack.done')}</After>
                          {one.why === 'no_address' && <After autoFocus={false} isBusy={act.isBusy} label={`${t('cameBack.right')}: ${nameOf(one)}`} press={() => say(one, 'right')}>{t('cameBack.right')}</After>}
                        </div>
                      </Lingers>
                      <Lingers isShown={stateOf(one) !== 'open'}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          <span className="text-label">{stateOf(one) !== 'open' && t(`cameBack.is.${stateOf(one)}`)}</span>
                          <After autoFocus={last.current === one.id} isBusy={act.isBusy} label={`${t('cameBack.undo')}: ${nameOf(one)}`} press={() => say(one, 'open')}>{t('cameBack.undo')}</After>
                        </div>
                      </Lingers>
                      {last.current === one.id && act.trouble}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {mayDecide && list === 'open' && rows.some(({ why }) => why === 'no_address') && <p className="mt-3 text-label text-secondary">{t('cameBack.right.hint')}</p>}
          </div>
        )}
        {data && (
          <ListPages
            label={t('cameBack.pages')}
            back={after ? { text: t('cameBack.toBegin'), go: () => go({}) } : null}
            on={data.next === null ? null : { text: t('agents.list.more'), go: () => go({ after: data.next! }) }}
          />
        )}
      </KnownPart>
    </Page>
  )

  function nameOf({ why, who }: LetterBack): string {
    return `${t(`cameBack.why.${why}`)}${who === null || who.length === 0 ? '' : `, ${who.map(visible).join(', ')}`}`
  }
}

/** Why it did not arrive, whom it was for, and the run that has sent it. */
function What({ area, one, isOpen }: { area: AreaOfMe; one: LetterBack; isOpen: boolean }) {
  const { t, language } = useTexts()
  const { why, isLate, who, said, sentAt, cameAt, action, connection, run, decision, decidedBy, decidedAt } = one
  const moment = (at: string): string => momentIn(language, Date.parse(at))
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="font-medium">{t(`cameBack.why.${why}`)}</h2>
        {isLate && <Pill tone="info">{t('cameBack.late')}</Pill>}
      </div>
      {who === null ? <p className="mt-1"><Unread one={one} /></p> : who.length > 0 && <p className="mt-1 break-words" data-who>{t('cameBack.to', { who: who.map(visible).join(', ') })}</p>}
      {said !== null && said !== '' && <blockquote className="mt-1 break-words"><bdi>{t('runs.quoted', { text: visible(said) })}</bdi></blockquote>}
      <p className="mt-1 text-label text-secondary">
        {t(isLate ? 'cameBack.sent.late' : 'cameBack.sent', { sent: moment(sentAt), came: moment(cameAt), action, connection: visible(connection) })} · <bdi>{run.package}.{run.workflow}</bdi> · <Link to={areaPath(area.id, 'runs', run.id)} className={LINK}>{t('cameBack.run')}</Link>
      </p>
      {!isOpen && decision !== null && decidedAt !== null && (
        <p className="mt-1 text-label text-secondary">{decidedBy === null ? t('cameBack.arrivedLater', { at: moment(decidedAt) }) : t('cameBack.decided', { who: decidedBy.name === null ? t('shell.somebody') : visible(decidedBy.name), at: moment(decidedAt) })}</p>
      )}
    </>
  )
}

/** Why nobody here can read whom it was for. */
function Unread({ one: { words, person } }: { one: Pick<LetterBack, 'words' | 'person'> }) {
  const { t } = useTexts()
  return t(words === 'hidden' ? 'cameBack.hidden' : words === 'shown' ? 'cameBack.gone' : person?.name ? 'cameBack.others' : 'cameBack.others.somebody', { name: visible(person?.name ?? '') })
}

/** A button that takes the place of another one: the second press of a double click was for that one. */
function After({ autoFocus, isBusy, label, press, children }: { autoFocus: boolean; isBusy: boolean; label: string; press(): void; children: ReactNode }) {
  const cameAt = useRef(Infinity)
  useEffect(() => {
    cameAt.current = performance.now()
  }, [])
  return <Button autoFocus={autoFocus} aria-disabled={isBusy} aria-label={label} onClick={() => void (isBusy || isTooSoon(cameAt.current) || press())}>{children}</Button>
}
