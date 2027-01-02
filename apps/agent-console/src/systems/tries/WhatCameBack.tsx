/** What came back of each try: one line for each, the newest first, and below it the answer, the reason of a no, or what still has to be said yes to. */
import type { AsksFirst } from '@nexgile/agent-connectors/schema'
import type { DataSchema, Json, ObjectData } from '@nexgile/agent-spec/schema'
import { fieldsOf, inOrder } from '@nexgile/agent-spec/values'
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { plainWord, type TextKey, type Texts } from '../../i18n/index.ts'
import { ComesOfIt } from '../../inbox/pages/ComesOfIt.tsx'
import { SendingNotice } from '../../inbox/pages/SendingNotice.tsx'
import { OutsideBox, Values } from '../../inbox/pages/Values.tsx'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Times, timesIn } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { sizeOf } from '../../ui/size.ts'
import { useHeard } from '../../ui/Voice.tsx'
import { HowItLooks } from './HowItLooks.tsx'
import { LineByLine } from './LineByLine.tsx'
import { besideIn } from './lines.ts'
import { messageIn } from './message.ts'
import { RecordTable } from './RecordTable.tsx'
import { tablesIn } from './records.ts'
import { allOf, headOf, inputOfUndo, pauseOf, type Told, valuesOf } from './words.ts'

/** One try, as the page remembers it. */
export interface Tried {
  id: string
  connection: string
  action: string
  title: { en: string; de: string }
  schema: ObjectData
  output: DataSchema
  input: Record<string, unknown>
  /** The input of the try of the same action before it. */
  before: Record<string, unknown> | null
  /** Why the system wants a person to say yes first. */
  asksFirst: AsksFirst[]
  /** The action that takes this one back. */
  undo: Undo | null
}
export interface Undo {
  action: string
  title: { en: string; de: string }
  schema: ObjectData
}
/** Opens the action that takes a try back, with what it needs. */
export type TakeBack = (action: string, input: Record<string, unknown>) => { to: string; onClick(): void }
type Look = Answer<'connections.tries.look'>
type Shown = NonNullable<Look['output']>

export interface WhatCameBackProps {
  area: AreaOfMe
  app: { name: string }
  all: readonly Tried[]
  timeZone: string | undefined
  takeBack: TakeBack
}

export function WhatCameBack({ area, app, all, timeZone, takeBack }: WhatCameBackProps) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-lg border bg-sunken px-4 py-4 text-label">
      <h2 id={id} className="text-title">
        {t('connections.try.back')}
      </h2>
      {all.length === 0 ? (
        <p className="text-secondary">{t('connections.try.back.none')}</p>
      ) : (
        <div className="@container">
          {/* on the smallest phones the result stands below the try. The roles say that it is a table all the same */}
          <table role="table" aria-labelledby={id} className="w-full table-fixed border-collapse @max-2xs:block">
            <thead role="rowgroup" className="@max-2xs:sr-only">
              <tr role="row" className="text-secondary">
                {(['connections.try.back.try', 'connections.try.back.result'] as const).map((title) => (
                  <th key={title} role="columnheader" scope="col" className="border-0 py-1 pe-2 text-start font-normal">
                    {t(title)}
                  </th>
                ))}
              </tr>
            </thead>
            {all.map((one, index) => (
              <Row key={one.id} area={area} app={app} one={one} isNewest={index === 0} timeZone={timeZone} takeBack={takeBack} />
            ))}
          </table>
          <AreaClock timeZone={timeZone} />
        </div>
      )}
    </section>
  )
}

const STATES: Record<Look['state'], { tone: PillTone; words: TextKey }> = {
  works: { tone: 'info', words: 'connections.try.state.works' },
  waits: { tone: 'info', words: 'connections.try.state.waits' },
  done: { tone: 'good', words: 'connections.try.state.done' },
  failed: { tone: 'bad', words: 'connections.try.state.failed' },
  stopped: { tone: 'none', words: 'connections.try.state.stopped' },
}

const told = (t: Texts['t'], { name, value, isYes }: Told): string => `${visible(name)}: ${isYes === undefined ? visible(value) : t(isYes ? 'runs.yes' : 'runs.no')}`

function Row({ area, app, one, isNewest, timeZone, takeBack }: Omit<WhatCameBackProps, 'all'> & { one: Tried; isNewest: boolean }) {
  const { t, language } = useTexts()
  const { data: look, at, error, refresh } = useAnswer('connections.tries.look', { params: { area: area.id, connection: one.connection, try: one.id } }, { every: (last) => pauseOf(last, serverNow()) })
  const [isOpen, setOpen] = useState<boolean | null>(null)
  const place = useRef<HTMLTableCellElement>(null)
  const ask = look?.asks?.id ?? null
  const lastAsk = useRef(ask)
  useEffect(() => {
    // the button that had the keyboard is gone together with the question
    if (lastAsk.current !== null && ask === null && document.activeElement === document.body) place.current?.focus()
    lastAsk.current = ask
  }, [ask])
  const value = look?.output && 'value' in look.output ? look.output.value : null
  const head = look?.state === 'done' && value !== null ? headOf(one.output, value, allOf(one.schema, one.input)) : null
  const state = look?.state ?? 'works'
  // a newer Runtime may have a state that this page does not know: its own word stands there
  const { tone, words } = Object.hasOwn(STATES, state) ? STATES[state] : { tone: 'none' as const, words: null }
  const back = look?.state === 'done' && one.undo && value !== null ? inputOfUndo(one.undo.schema, one.input, value) : null
  const isAsked = look?.state === 'waits' && look.asks === null
  const result = head === null ? isAsked ? t('connections.try.state.held') : words === null ? plainWord(state) : t(words) : 'count' in head ? t('connections.try.entries', { count: head.count }) : head.map((each) => told(t, each)).join(' · ')
  const title = one.title[language]
  // whoever does not see the page hears how it ended, and that it waits for them
  useHeard(() => (look && look.state !== 'works' ? `${title}: ${result}` : null), { when: look && `${look.state} ${look.asks?.id ?? ''}`, isAnswer: true })
  const times = timesIn(language, timeZone ?? 'UTC', look?.startedAt ?? new Date(serverNow()).toISOString(), look?.endedAt ?? look?.startedAt ?? new Date(serverNow()).toISOString())
  const hasMore = look !== undefined && look.output !== null
  const isShown = isOpen ?? isNewest
  return (
    <tbody role="rowgroup" data-try-of={one.action} data-state={look?.state ?? 'works'} className="@max-2xs:block">
      <tr role="row" className="border-t border-subtle hover:bg-transparent @max-2xs:block">
        <th role="rowheader" scope="row" className="min-w-0 border-0 py-2 pe-2 text-start align-top font-normal break-words @max-2xs:block @max-2xs:pb-0">
          <span className="block font-medium">{title}</span>
          {valuesOf(one.schema, one.input, one.before).map((written) => (
            <span key={written.name} className="block break-words text-secondary">
              {told(t, written)}
            </span>
          ))}
        </th>
        <td role="cell" ref={place} tabIndex={-1} data-press-result={isNewest ? '' : undefined} className="min-w-0 border-0 py-2 align-top break-words @max-2xs:block">
          <Pill tone={tone}>{result}</Pill>
        </td>
      </tr>
      <tr role="row" className="hover:bg-transparent @max-2xs:block">
        <td role="cell" colSpan={2} className="border-0 pb-3 @max-2xs:block">
          <div className="space-y-3 empty:hidden">
            {/* what the Runtime and the system say about a call is in English */}
            {look?.problem && (
              <p lang="en" className="break-words">
                {visible(look.problem.message)}
              </p>
            )}
            {isAsked && <p>{t('connections.try.held')}</p>}
            {look?.asks && <Asked key={look.asks.id} area={area.id} one={one} asks={look.asks} times={times} at={at} refresh={refresh} />}
            {look?.state === 'stopped' && <p>{t('connections.try.stopped')}</p>}
            {!look && error && <ErrorNotice error={error} />}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
              {hasMore && (
                <Button aria-expanded={isShown} onClick={() => setOpen(!isShown)}>
                  {t('connections.try.whole')}
                </Button>
              )}
              {area.sees.runs && look && look.state !== 'works' && (
                <Link to={areaPath(area.id, 'runs', one.id)} className="underline underline-offset-2">
                  {t('connections.try.record')}
                </Link>
              )}
            </div>
            {hasMore && isShown && <Outside system={app.name} schema={one.output} input={one.input} shown={look.output!} times={times} />}
            {back && (
              <p className="break-words">
                {t('connections.try.undo')}{' '}
                <Link {...takeBack(one.undo!.action, back)} className="underline underline-offset-2">
                  {one.undo!.title[language]}
                </Link>
              </p>
            )}
          </div>
        </td>
      </tr>
    </tbody>
  )
}

/** What came from outside, or what goes there: a long one is only its beginning. */
function Outside({ system, schema, input, shown, times }: { system: string; schema: DataSchema; input: Tried['input']; shown: Shown; times: Times }) {
  const { t, language } = useTexts()
  const message = 'cut' in shown ? null : messageIn(schema, shown.value, input)
  const beside = 'cut' in shown ? null : besideIn(schema, shown.value as Json)
  const { schema: shape, rest: value } = beside ?? { schema, rest: 'cut' in shown ? null : (shown.value as Json) }
  const { tables, rest, after } = 'cut' in shown ? { tables: [], rest: null, after: null } : tablesIn(shape, inOrder(shape, value))
  return (
    <OutsideBox source={t('connections.try.from', { system })}>
      {'cut' in shown ? (
        <>
          <pre className="max-h-96 overflow-auto font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere" tabIndex={0}>
            {visible(shown.cut)}
          </pre>
          <p className="mt-2 text-secondary">{t('connections.try.cut', { size: sizeOf(language, shown.bytes) })}</p>
        </>
      ) : (
        <div className="space-y-3">
          {message && (
            <>
              <p className="font-medium">{t('connections.try.looks')}</p>
              <HowItLooks message={message} times={times} />
            </>
          )}
          {beside && <LineByLine {...beside} />}
          {(rest !== null || tables.length === 0) && <Values value={rest} fields={fieldsOf(shape)} times={times} />}
          {tables.map((records, index) => (
            <RecordTable key={index} records={records} times={times} />
          ))}
          {after !== null && <Values value={after} fields={fieldsOf(schema)} times={times} />}
        </div>
      )}
    </OutsideBox>
  )
}

/** In real work a person whom the package names is asked. Here it is whoever tries it, and they read the same: what would come of a yes. */
function Asked({ area, one, asks, times, at, refresh }: { area: string; one: Tried; asks: NonNullable<Look['asks']>; times: Times; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { state, send } = useSend(refresh)
  const isOff = state.kind === 'sends' || (state.kind === 'unsure' && !isHeard(at, state.since))
  const say = (answer: 'yes' | 'no') => () =>
    void send(
      () => client('connections.tries.answer', { params: { area, connection: one.connection, try: one.id }, body: { ask: asks.id, answer } }),
      refresh,
    )
  return (
    <div className="space-y-3 rounded-lg border bg-paper px-3 py-3" data-asks={asks.id}>
      <p className="font-medium break-words">{t('connections.try.asks')}</p>
      {one.asksFirst.map((because) => (
        <p key={because} className="break-words">
          {t(`connections.actions.first.${because}`)}
        </p>
      ))}
      <ComesOfIt area={area} view={{ shows: asks.shows, files: [], asksFirst: one.asksFirst }} times={times} />
      {asks.shows === null && ('cut' in asks.input ? <p className="break-words">{visible(asks.input.cut)}</p> : <Values value={inOrder(one.schema, asks.input.value as Json)} fields={fieldsOf(one.schema)} times={times} />)}
      {one.undo === null && <p>{t('connections.try.final')}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button look="main" disabled={isOff} onClick={say('yes')}>
          {t('connections.try.yes')}
        </Button>
        <Button disabled={isOff} onClick={say('no')}>
          {t('connections.try.no')}
        </Button>
        {state.kind === 'sends' && <span className="text-secondary">{t('reason.sends')}</span>}
      </div>
      <SendingNotice state={state} at={at} sent="other" became="nothing" />
    </div>
  )
}
