/**
 * One real run in the table of its set (EVA-6): what went in, how it ended, and whether that was right. A press on Right or Wrong, or the keys J and N, says it at once. Somebody
 * who has 300 of them goes on to the next one without waiting for the answer to the last.
 */
import { latinOf } from '@nexgile/ui/letter-key'
import { type KeyboardEvent, type MouseEvent, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Lock } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioCaseDecide, StudioTestCase } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { reasonOf } from '../../../shell/errors'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { BADGE } from '../../judges/parts'
import { focusLater, usePress, type TakeFocus } from '../../meanwhile'
import { useOnce } from '../../once'
import { keepUnsent, unsentOf } from '../../unsent'
import { Marked, Refused, Values } from '../parts'
import { testsProblem } from '../problems'
import { type Field, placesIn, valueWords } from '../values'
import { cameOf, type Choices, endLines, type EndLine, markOfRun, otherLines } from './end'
import { isUnsentRight, RightForm } from './RightForm'
import { LastTests } from '../WithRelease'

export interface RunRowProps {
  client: StudioClient
  params: { orgId: string; projectId: string; setId: string }
  one: StudioTestCase
  number: number
  choices: Choices | undefined
  /** The field with the text that says most about these runs. */
  main: Field | null
  mayDecide: boolean
  codeHref(path: string): string
  onChanged(one: StudioTestCase, words: string): void
  /** Somebody else was faster: the page shows what is true now. */
  onOutdated(focus: TakeFocus): void
  /** Goes to the row before or after this one. False: there is none. */
  onMove(by: 1 | -1): boolean
}

/** Rows whose keys do something of their own. */
const OWN_KEYS = 'input, textarea, select, [role="radiogroup"]'
const INTERACTIVE = 'a, button, input, textarea, select, label, [role="radiogroup"]'
const MOST_SHOWN = 280
const cut = (text: string): string => (text.length > MOST_SHOWN ? `${text.slice(0, MOST_SHOWN).toWellFormed().trimEnd()}…` : text)

const LOOKS = { right: 'bg-success-tint text-success', wrong: 'bg-destructive-tint text-destructive', open: 'bg-fill-selected text-foreground', 'left out': 'bg-sunken text-secondary' } as const
const MARK_WORDS = { right: 'studio.tests.runs.mark.right', wrong: 'studio.tests.runs.mark.wrong', open: 'studio.tests.runs.mark.open', 'left out': 'studio.tests.runs.mark.leftOut' } as const

export function Lines({ lines, made }: { lines: readonly EndLine[]; made: readonly string[] }) {
  return lines.map(({ what, words, values }, index) => (
    <p key={index} dir="auto" className={`wrap-anywhere ${what === 'action' ? 'text-label-sm text-secondary' : ''}`} data-end={what}>
      {what === 'action' && values.length > 0 ? `${words}: ` : words}<Marked text={values.join(', ')} words={made} />
    </p>
  ))
}

export function RunRow({ client, params, one, number, choices, main, mayDecide, codeHref, onChanged, onOutdated, onMove }: RunRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const run = one.run!
  const place = `tests.run.${one.id}`
  const [isOpen, setOpen] = useState(false)
  // who wrote what would have been right and did not send it, goes on with it
  const [isWriting, setWriting] = useState(() => mayDecide && run.path === null && unsentOf(place, isUnsentRight) !== null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const name = useRef<HTMLButtonElement>(null)
  const once = useOnce()
  const press = usePress(testsProblem)
  const running = useRef(false)
  /** Of the press that opened the form. */
  const opened = useRef<TakeFocus | null>(null)
  const writeRight = (focus: TakeFocus) => {
    opened.current = focus
    setWriting(true)
  }
  const mark = markOfRun(one)
  const came = cameOf(one)
  const mayChange = mayDecide && run.path === null

  /** `next`: the person goes on to the row after this one, whatever the answer is. */
  const say = async (what: 'right' | 'wrong' | 'nobody', goesOn = false) => {
    if (running.current) return
    const body: StudioCaseDecide = { revision: one.revision, note: one.note, ...(what === 'right' ? { who: 'person', said: 0 } : { who: what }) }
    const now = press()
    running.current = true
    setBusy(what)
    setError(null)
    if (goesOn) onMove(1)
    try {
      const decided = await once(body, (idempotencyKey) => client.call('studio.tests.decide', { params: { ...params, caseId: one.id }, body }, { idempotencyKey }))
      if (what !== 'wrong') {
        keepUnsent(place, null)
        setWriting(false)
      }
      onChanged(decided, t(`studio.tests.runs.did.${what}`, { number }))
      // the button that was pressed is gone
      if (!goesOn && what !== 'wrong') now.focus(name.current)
      if (what === 'wrong') writeRight(now.focus)
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      if (['changed', 'is_a_file'].includes(reasonOf(caught) ?? '')) onOutdated(now.focus)
    }
    running.current = false
    setBusy(null)
  }
  const lock = async () => {
    if (running.current) return
    const now = press()
    running.current = true
    setBusy('lock')
    setError(null)
    try {
      await once(['lock', !one.locked], (idempotencyKey) => client.call('studio.tests.lock', { params, body: { cases: [one.id], locked: !one.locked } }, { idempotencyKey }))
      onChanged({ ...one, locked: !one.locked, revision: one.revision + 1 }, t(one.locked ? 'studio.tests.done.oneOpened' : 'studio.tests.done.oneLocked'))
    } catch (caught) {
      setError(caught)
      now.failed(caught)
    }
    running.current = false
    setBusy(null)
  }
  const keys = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || (event.target as Element).closest(OWN_KEYS)) return
    const letter = latinOf(event)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (onMove(event.key === 'ArrowDown' ? 1 : -1)) event.preventDefault()
    } else if (mayChange && !event.repeat && !isWriting && (letter === 'j' || letter === 'n')) {
      event.preventDefault()
      if (letter === 'j') void (mark === 'right' ? onMove(1) : say('right', true))
      else if (mark === 'wrong') writeRight(focusLater())
      else void say('wrong')
    }
  }

  /** A click beside the buttons: the keys are for this run from now on. Whoever marks a text to copy it goes on with that. */
  const toKeys = (event: MouseEvent<HTMLLIElement>) => {
    if (!isWriting && !(event.target as Element).closest(INTERACTIVE) && window.getSelection()?.isCollapsed !== false) name.current?.focus({ preventScroll: true })
  }

  const text = main && placesIn(one.input).find(([at]) => at === main.id)?.[1]
  const others = placesIn(one.input).filter(([at, value]) => at !== main?.id && value !== '' && value !== null).slice(0, main ? 3 : 6)
  const titleOf = (at: string) => choices?.input.find((field) => field.id === at)
  /** What people have said of it in the Runtime, and judges who did not find it good. */
  const note = written(run.note ?? '').trim()
  const right = mark === 'wrong' && one.right ? otherLines(t, came, one.right, choices) : []
  return (
    <li className="grid min-w-0 gap-x-4 gap-y-2 border-t border-border py-3 md:grid-cols-[minmax(0,2.4fr)_minmax(0,1.2fr)_minmax(10.5rem,1.2fr)]" onKeyDown={keys} onClick={toKeys} data-run={one.id} data-run-mark={mark} data-run-locked={one.locked || undefined}>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <button
          ref={name} type="button" onClick={() => setOpen(!isOpen)} aria-expanded={isOpen} aria-controls={isOpen ? `${id}-all` : undefined} data-run-name="" aria-keyshortcuts={mayChange ? 'J N ArrowUp ArrowDown' : 'ArrowUp ArrowDown'}
          className="group flex min-w-0 max-w-full items-start gap-1.5 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <ChevronDown aria-hidden="true" className="mt-0.5 size-4 shrink-0 -rotate-90 text-secondary transition-transform group-aria-expanded:rotate-0 motion-reduce:transition-none rtl:rotate-90" />
          <span id={`${id}-name`} dir="auto" className="min-w-0 whitespace-pre-line wrap-anywhere">
            <span className="sr-only">{t('studio.tests.runs.row', { number })} </span>
            {typeof text === 'string' && text.trim() !== '' ? <>“<Marked text={cut(written(text.trim()))} words={run.made} />”</> : <span className="font-medium">{written(run.title)}</span>}
          </span>
        </button>
        {others.length > 0 && (
          <p dir="auto" className="ps-5.5 text-label-sm text-secondary wrap-anywhere">
            <Marked text={others.map(([at, value]) => t('studio.tests.value.named', { name: titleOf(at)?.title ?? at, value: cut(valueWords(t, value, titleOf(at)?.type)) })).join(', ')} words={run.made} />
          </p>
        )}
        {one.lastTests && <div className="ps-5.5"><LastTests tests={one.lastTests} isShort /></div>}
        {run.problem !== null && <p className="ps-5.5 text-label-sm text-destructive wrap-anywhere" data-run-problem="">{t('studio.tests.runs.problem', { problem: run.problem })}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 max-md:ps-5.5">
        <p className="text-label-sm text-secondary md:sr-only">{t('studio.tests.runs.column.result')}</p>
        <Lines lines={endLines(t, came, choices)} made={run.made} />
        {/* what was wrong with it, in front of whoever has to say whether it was right */}
        {mark === 'open' && note !== '' && <p dir="auto" className="text-label-sm text-secondary whitespace-pre-line wrap-anywhere" data-run-note=""><Marked text={cut(note)} words={run.made} /></p>}
      </div>
      <div className="flex min-w-0 flex-col items-start gap-1.5 max-md:ps-5.5">
        <p className="text-label-sm text-secondary md:sr-only">{t('studio.tests.runs.column.right')}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {mark === 'open' && mayChange
            ? (['right', 'wrong'] as const).map((what) => (
              <SecondaryButton key={what} onClick={() => void say(what)} disabled={busy !== null} aria-busy={busy === what} aria-describedby={`${id}-name`} className="h-8 px-3 max-sm:h-10" data-say={what}>{t(`studio.tests.runs.say.${what}`)}</SecondaryButton>
            ))
            : <span className={`${BADGE} ${LOOKS[mark]}`} data-mark={mark}>{t(MARK_WORDS[mark])}</span>}
          {one.locked && <span className="inline-flex items-center gap-1 text-label-sm text-secondary"><Lock aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.tests.case.locked')}</span>}
        </div>
        {right.length > 0 && (
          <div className="flex min-w-0 max-w-full flex-col gap-0.5 rounded-lg border border-border px-2.5 py-1.5" data-run-right="">
            <p className="text-label-sm text-secondary">{t('studio.tests.runs.wouldBe')}</p>
            <Lines lines={right} made={run.made} />
          </div>
        )}
        {mark === 'wrong' && !one.right && !isWriting && (
          mayChange ? <button type="button" onClick={() => writeRight(focusLater())} aria-describedby={`${id}-name`} className={LINK} data-write-right="">{t('studio.tests.runs.whatWouldBe')}</button> : <p className="text-label-sm text-secondary">{t('studio.tests.runs.notSaidYet')}</p>
        )}
      </div>
      {error !== null && <div className="min-w-0 md:col-span-full"><Refused error={error} /></div>}
      {isWriting && mayChange && (
        <div className="min-w-0 md:col-span-full">
          <RightForm
            client={client} params={params} one={one} choices={choices} place={place} describedBy={`${id}-name`} focus={opened.current} onOutdated={onOutdated}
            onClose={() => {
              setWriting(false)
              name.current?.focus()
            }}
            onDecided={(decided, focus) => {
              setWriting(false)
              onChanged(decided, t('studio.tests.runs.did.other', { number }))
              focus(name.current)
            }}
          />
        </div>
      )}
      {isOpen && (
        <div id={`${id}-all`} className="flex min-w-0 flex-col gap-3 rounded-lg bg-sunken p-3 md:col-span-full" data-run-all="">
          <Values values={one.input} fields={choices?.input ?? []} marks={run.made} />
          {run.isCut && <p className="text-label-sm text-secondary" data-run-cut="">{t('studio.tests.runs.isCut')}</p>}
          <AboutRun one={one} note={mark === 'open' && cut(note) === note ? '' : note} codeHref={codeHref} />
          {mayChange && (
            <div role="group" aria-labelledby={`${id}-name`} className="flex flex-wrap gap-2">
              {mark !== 'open' && mark !== 'right' && <SecondaryButton onClick={() => void say('right')} disabled={busy !== null} data-say="right">{t('studio.tests.runs.say.rightAfterAll')}</SecondaryButton>}
              {mark !== 'open' && !isWriting && <SecondaryButton onClick={() => (mark === 'wrong' ? writeRight(focusLater()) : void say('wrong'))} disabled={busy !== null} data-say="wrong">{t(mark === 'wrong' ? 'studio.tests.runs.say.writeAgain' : 'studio.tests.runs.say.wrongAfterAll')}</SecondaryButton>}
              {mark !== 'left out' && <SecondaryButton onClick={() => void say('nobody')} disabled={busy !== null} data-say="nobody">{t('studio.tests.runs.say.leaveOut')}</SecondaryButton>}
              {one.state === 'ready' && <SecondaryButton onClick={() => void lock()} disabled={busy !== null} data-lock-one="">{t(one.locked ? 'studio.tests.case.open' : 'studio.tests.case.lock')}</SecondaryButton>}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

/** Where the run was, what people said there and here, and where its test is now. */
function AboutRun({ one, note, codeHref }: Pick<RunRowProps, 'one' | 'codeHref'> & { note: string }) {
  const { t } = useTranslation()
  const run = one.run!
  const says = ['confirmed', 'corrected', 'wrong', 'taken_back'].find((known) => known === run.says)
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm">
      <p dir="auto" className="text-secondary whitespace-pre-line wrap-anywhere">{t('studio.tests.runs.about', { title: written(run.title), release: run.release })}{says && ` ${t(`studio.tests.runs.says.${says}`)}`}{note !== '' && ` ${t('studio.tests.case.note', { note })}`}</p>
      {one.lastTests && one.lastTests.passed === one.lastTests.runs && <LastTests tests={one.lastTests} />}
      {one.decidedAt && (
        <p dir="auto" className="text-secondary wrap-anywhere" data-run-decided="">
          {t('studio.tests.runs.decided', { name: one.decidedBy?.name ?? t('studio.registry.somebody'), time: formatDateTime(one.decidedAt) })}{one.note && ` ${t('studio.tests.case.note', { note: one.note })}`}
        </p>
      )}
      {run.path !== null
        ? <p dir="auto" className="wrap-anywhere" data-run-file={run.path}>{t('studio.tests.runs.isFile')} <ShellLink href={codeHref(run.path)} className={LINK}>{run.path}</ShellLink></p>
        : one.state === 'ready' && <p className="text-secondary" data-run-waits={run.waits || undefined}>{t(run.waits ? 'studio.tests.runs.notThereYet' : 'studio.tests.runs.isRow')}</p>}
    </div>
  )
}

/** Takes the focus to a row after it is there: the next page of the list comes with an answer. */
export function useRowMoves(count: number, onEnd: () => void): { list: React.RefObject<HTMLUListElement>; move(at: number, by: 1 | -1): boolean } {
  const list = useRef<HTMLUListElement>(null)
  /** Where the presses lead that came while the next page was on its way, and the row on which the keys stood. */
  const waits = useRef<{ from: number; to: number } | null>(null)
  const go = (to: number): boolean => {
    const row = list.current?.children[to]?.querySelector<HTMLElement>('[data-run-name]')
    row?.focus()
    // the browser scrolls so far that the row is there, and its end with the buttons may still be below
    row?.closest('li')?.scrollIntoView({ block: 'nearest' })
    return row !== undefined && row !== null
  }
  useEffect(() => {
    if (waits.current === null || waits.current.from >= count - 1) return
    const { from, to } = waits.current
    waits.current = null
    // unless the person did something else meanwhile
    if (document.activeElement === list.current?.children[from]?.querySelector('[data-run-name]')) go(Math.min(to, count - 1))
  }, [count])
  return {
    list,
    move(at, by) {
      if (at + by < 0) return false
      // the next page is on its way before the person needs it
      if (by === 1 && at + by >= count - AHEAD) onEnd()
      if (at + by < count) {
        waits.current = null
        return go(at + by)
      }
      // every press counts, also of somebody who holds the key down
      waits.current = { from: at, to: (waits.current?.from === at ? waits.current.to : at) + by }
      return false
    },
  }
}
const AHEAD = 10
