/** `alerts/<id>`: one alert that was told, the page behind the link of its messages. Whoever looks after it says so here, and then nobody hears of it again before it is over. */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, isHere, mayOpen, PAGES } from '../../pages/index.ts'
import { pathToLimit } from '../../budgets/asked.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { pathTo } from '../asked.ts'
import { foundMore, foundTitle, hostOf, isOfDay, minutesIn, placeOf, type Rule, stateOfTold, whenIn, whenMore, whenTitle } from '../words.ts'
import { whyWords } from '../shared.ts'
import { BackToAlerts } from './ToldList.tsx'

type One = Answer<'alerts.told_one'>

export function OneTold({ area, me, id }: { area: AreaOfMe; me: { id: string }; id: string }) {
  const texts = useTexts()
  const known = useAnswer('alerts.told_one', { params: { area: area.id, id } })
  const { data } = known
  const title = data ? foundTitle(texts, data, data.timeZone) : texts.t('alerts.title')
  return (
    <Page title={title} known={known} above={<BackToAlerts area={area.id} />}>
      {data && (
        <div className="max-w-4xl space-y-6">
          <Taking area={area.id} me={me.id} told={data} at={known.at} refresh={known.refresh} />
          <Facts area={area} told={data} />
          <Messages told={data} />
          <AreaClock timeZone={data.timeZone} />
        </div>
      )}
    </Page>
  )
}

function Taking({ area, me, told, at, refresh }: { area: string; me: string; told: One; at: number | null; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  /** Gets the focus when the button has gone, because it was over a moment before. */
  const box = useRef<HTMLElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** What was pressed, until the page shows what came of it. */
  const [said, setSaid] = useState<{ text: TextKey; who?: string } | null>(null)
  const { id, taken, overAt, mayTake } = told
  const isMine = taken?.by.id === me
  const shown = stateOfTold(texts, told)
  const params = { area, id }
  const other = (error: unknown): null => {
    // it was over, or somebody gave it back, a moment before: the page shows that
    if (error instanceof ApiError && (error.reason === 'over' || error.reason === 'not_taken')) return null
    throw error
  }
  /** What is on its way, for when its answer gets lost. */
  const [wish, setWish] = useState<'take' | 'back'>('take')
  const take = (): void => {
    setSaid(null)
    setWish('take')
    void send(
      () => client('alerts.take', { params }).catch(other),
      async (answer) => {
        await refresh()
        if (answer === null) focusOn(() => box.current)
        setSaid(answer === null ? { text: 'alerts.said.over' } : answer.isYou ? { text: 'alerts.said.taken' } : { text: 'alerts.said.other', who: visible(answer.by.name ?? t('shell.somebody')) })
      },
    )
  }
  const giveBack = (): void => {
    setSaid(null)
    setWish('back')
    void send(
      () => client('alerts.give_back', { params }).then(() => 'back' as const).catch(other),
      async (answer) => {
        await refresh()
        if (answer === null) focusOn(() => box.current)
        setSaid(answer === null ? null : { text: 'alerts.said.back' })
      },
    )
  }
  const isUnsure = state.kind === 'unsure'
  const isDone = said === null && (wish === 'take' ? isMine : taken === null)
  // the answer got lost, and the page sees that it was done
  useEffect(() => {
    if (isUnsure && isDone) setSaid({ text: wish === 'take' ? 'alerts.said.taken' : 'alerts.said.back' })
  }, [isUnsure, isDone, wish])
  return (
    <section ref={box} tabIndex={-1} aria-label={t('alerts.column.state')} className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Pill tone={shown.tone}>{shown.text}</Pill>
        {/* one button for both, so whoever has pressed it with the keyboard is still at it */}
        {mayTake && overAt === null && (
          <Button look={taken === null ? 'main' : 'usual'} disabled={isBlocked(state, at)} onClick={taken === null ? take : giveBack}>
            {t(taken === null ? 'alerts.take' : isMine ? 'alerts.giveBack' : 'alerts.giveBack.other')}
          </Button>
        )}
      </div>
      <p className="text-label text-secondary">{t(isOfDay(told) ? 'alerts.next.day' : overAt !== null ? 'alerts.next.over' : taken !== null ? 'alerts.next.taken' : told.againAt !== null ? 'alerts.next.again' : 'alerts.next.once', { at: whenIn(texts, told.againAt ?? told.openedAt, serverNow(), told.timeZone) })}</p>
      <Said when={said} isAnswer className="empty:hidden">
        {said && <Notice kind="good">{t(said.text, { who: said.who ?? '' })}</Notice>}
      </Said>
      <div role="alert" className="empty:hidden">
        {state.kind === 'unsure' && said === null && <NoAnswer text="changes.unsure" at={at} lost={state} />}
      </div>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
    </section>
  )
}

/** What the name of an alert begins with that stands in a limit itself, under "tell somebody". */
const OF_LIMIT = 'limit:'
/** And that of the one that is always there for runs that are tried again. It stands nowhere in the settings. */
const OF_TRIES = 'tries:'

function Facts({ area, told }: { area: AreaOfMe; told: One }) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  const { alert, asked, since, openedAt, overAt, taken, timeZone, titles } = told
  const rule = asked as unknown as Pick<Rule, 'when' | 'forMinutes'>
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  const place = placeOf(told)
  const page = place && PAGES.find(({ path }) => path === place.parts[0])
  const more = whenMore(texts, rule, titles)
  const rows: Array<[string, ReactNode] | null> = [
    [t('alerts.fact.alert'), <>
      {!alert.startsWith(OF_TRIES) && isHere({ feature: 'alerts' }, area) && area.roles.some((role) => ['administrator', 'operator', 'builder', 'auditor'].includes(role)) ? (
        <Link to={alert.startsWith(OF_LIMIT) ? pathToLimit(area.id, alert.slice(OF_LIMIT.length)) : pathTo(area.id, { kind: 'alert', alert })} className="text-link underline underline-offset-2 hover:no-underline">{whenTitle(texts, rule.when)}</Link>
      ) : whenTitle(texts, rule.when)}
      {more !== '' && <span className="block text-secondary">{more}</span>}
    </>],
    ...foundMore(texts, told, timeZone, now).map(({ name, text }): [string, ReactNode] => [t(name), text]),
    [t('alerts.fact.since'), moment(since)],
    [t('alerts.fact.told'), moment(openedAt)],
    taken && [t('alerts.fact.taken'), t('alerts.fact.taken.by', { who: visible(taken.by.name ?? t('shell.somebody')), at: moment(taken.at) })],
    overAt === null || isOfDay(told) ? null : [t('alerts.fact.over'), `${moment(overAt)} (${minutesIn(texts, Math.max(1, Math.round((Date.parse(overAt) - Date.parse(since)) / 60_000)))})`],
  ]
  return (
    <div className="space-y-4">
      <dl className="divide-y divide-subtle rounded-lg border bg-paper px-4 text-label">
        {rows.map(
          (row) =>
            row && (
              <div key={row[0]} className="gap-4 py-3 sm:grid sm:grid-cols-[14rem_minmax(0,1fr)]">
                <dt className="text-secondary">{row[0]}</dt>
                <dd className="min-w-0 wrap-anywhere">{row[1]}</dd>
              </div>
            ),
        )}
      </dl>
      {place && page && mayOpen(page, area) && <LinkButton to={areaPath(area.id, ...place.parts) + (place.query === undefined ? '' : `?${place.query}`)}>{t(place.text)}</LinkButton>}
    </div>
  )
}

function Messages({ told: { messages, timeZone } }: { told: One }) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  return (
    <section aria-labelledby="messages">
      <h2 id="messages" className="mb-2 text-label-lg font-semibold">
        {t('alerts.messages')}
      </h2>
      {messages.length === 0 ? (
        <p className="text-label">{t('alerts.messages.none')}</p>
      ) : (
        <Table
          label={t('alerts.messages')}
          columns={[
            { id: 'at', name: t('alerts.column.at'), className: 'w-[20%]' },
            { id: 'to', name: t('alerts.column.to'), className: 'w-[34%]' },
            { id: 'about', name: t('alerts.column.message') },
            { id: 'came', name: t('alerts.column.came'), className: 'w-[26%]' },
          ]}
        >
          {messages.map((one, index) => (
            <Row key={index}>
              <Cell of="at">{whenIn(texts, one.endedAt ?? one.at, now, timeZone)}</Cell>
              <RowName>
                {one.by === 'email' ? visible(one.to) : one.by === 'webhook' ? t('alerts.tells.webhook', { host: hostOf(one.to) }) : t(`alerts.tells.${one.by}`, { name: t('runs.quoted', { text: visible(one.to) }) })}
                {one.isLast && <span className="block text-secondary">{t('alerts.messages.last')}</span>}
              </RowName>
              <Cell of="about">{t(`alerts.message.${one.kind}`)}</Cell>
              <Cell of="came">
                <span className={one.state === 'failed' ? 'font-medium text-destructive' : ''}>
                  {t(`alerts.came.${one.state}`)}
                  {one.status !== null && ` (${one.status})`}
                </span>
                {one.tries > 1 && <span className="block text-secondary">{t('alerts.came.tries', { count: one.tries })}</span>}
                {one.code !== null && one.state !== 'sent' && <span className="block text-secondary">{whyWords(texts, one)}</span>}
              </Cell>
            </Row>
          ))}
        </Table>
      )}
    </section>
  )
}
