/**
 * On the page of a run that ended in the middle: what it has done in other systems, the last one first, because in this order somebody takes it back, and what it did not do any
 * more (#2215). Nobody has to read the whole story for it, or know the workflow by heart.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { EVERY_MS, useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed } from '../../ui/Page.tsx'
import { type ActionLeft, canBeTakenBack, inNumbers, type Left, missingOf, nameOfAction, standOf } from '../behind.ts'
import { nameOfRun } from '../name.ts'
import type { Times } from '../times.ts'
import { Settle } from './Settle.tsx'

/** So many stand there at first. Whoever takes them back begins with these. */
const FIRST = 5
/** While one of them is at its system, or is about to be taken back. */
const SOON_MS = 3000
const isMoving = (left: Left | undefined): boolean => left !== undefined && (left.numbers.atWork > 0 || left.actions.some(({ takenBack }) => takenBack?.state === 'claimed' || takenBack?.state === 'sent'))

export interface LeftBehindProps {
  area: AreaOfMe
  run: string
  times: Times
  isPrint: boolean
  /** Somebody has said something about the run: the page asks for it, and for its record. */
  refresh?(): void
  /** It stands there, or it is known that there is nothing to say. */
  onKnown?(): void
}

export function LeftBehind({ area, run, times, isPrint, refresh, onKnown }: LeftBehindProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isWhole, setWhole] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const known = useAnswer('runs.left', { params: { area: area.id, run } }, { every: (last) => (isMoving(last) ? SOON_MS : EVERY_MS) })
  const { data: left, error } = known
  const list = useRef<HTMLOListElement>(null)
  // the button is gone after the press: whoever goes on with the keyboard is at the first one that came
  useEffect(() => {
    if (isWhole) (list.current?.children[FIRST] as HTMLElement | undefined)?.focus()
  }, [isWhole])
  const isThere = left !== undefined || error !== null
  useEffect(() => {
    if (isThere) onKnown?.()
  }, [isThere])
  if (!left) return error ? <Failed error={error} refresh={known.refresh} /> : null
  const { actions, numbers, notDone, goesOn, settled } = left
  if (actions.length === 0 && settled === null && (goesOn || notDone?.length === 0)) return null
  const shown = isWhole || isPrint ? actions : actions.slice(0, FIRST)
  const mayUndo = maySee({ needs: 'actions.undo' }, area.roles)
  const count = numbers.stand + numbers.unknown + numbers.atWork + numbers.takenBack
  return (
    <section aria-labelledby={id} data-left-behind="" className="my-4 max-w-3xl rounded-lg border bg-paper p-4 text-label print:border-0 print:p-0">
      <h2 id={id} tabIndex={-1} className="mb-2 text-lg font-semibold">
        {t('runs.behind.title')}
      </h2>
      <p>{inNumbers(texts, numbers).join(' ')}</p>
      {goesOn && <p className="mt-1">{t('runs.behind.goesOn')}</p>}
      {mayUndo && !isPrint && actions.filter(canBeTakenBack).length > 1 && <p className="mt-1 text-secondary">{t('runs.behind.order')}</p>}
      {actions.length > 0 && (
        <ol ref={list} className="mt-3 divide-y divide-subtle border-y">
          {shown.map((one) => (
            <OneAction key={one.id} one={one} area={area} run={run} times={times} mayUndo={mayUndo} isPrint={isPrint} />
          ))}
        </ol>
      )}
      {shown.length < actions.length && (
        <Button className="mt-3" onClick={() => setWhole(true)}>
          {t('runs.behind.all', { count: actions.length })}
        </Button>
      )}
      {shown.length === actions.length && count > actions.length && <p className="mt-2 text-secondary">{t('runs.behind.older', { count: count - actions.length })}</p>}
      {!goesOn && (
        <>
          <h3 className="mt-4 mb-1 font-semibold">{t('runs.behind.notDone')}</h3>
          {notDone === null ? (
            <p>{t('runs.behind.notDone.unknown')}</p>
          ) : notDone.length === 0 ? (
            <p>{t('runs.behind.notDone.none')}</p>
          ) : (
            <ul className="ms-4 list-disc space-y-1">
              {notDone.map((step) => (
                <li key={step.step} data-not-done={step.step} className="break-words">
                  <span className="font-medium">{visible(step.title)}</span>
                  {`: ${missingOf(texts, step)}`}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {settled && <SaidOfIt settled={settled} times={times} />}
      {note !== null && <p role="status" className="mt-3 font-medium">{note}</p>}
      {!goesOn && !settled && !isPrint && maySee({ needs: 'runs.settle' }, area.roles) && (
        <div className="mt-4">
          <Settle
            area={area.id} runs={[run]} at={known.at} refresh={() => void known.refresh()} next={() => document.getElementById(id)}
            onDone={(said) => {
              setNote(said)
              void known.refresh()
              refresh?.()
            }}
          />
        </div>
      )}
    </section>
  )
}

/** In the place of the button, so that nobody does the rest a second time. */
function SaidOfIt({ settled: { at, person, reason }, times }: { settled: NonNullable<Left['settled']>; times: Times }) {
  const { t } = useTexts()
  const said = { who: person.name === null ? t('shell.somebody') : visible(person.name), at: times.moment(at) }
  return (
    <div data-settled="" className="mt-4">
      <p className="font-medium">{t(reason === null ? 'runs.behind.settled.silent' : 'runs.behind.settled', said)}</p>
      {reason !== null && (
        <blockquote className="my-1 border-s-2 border-control ps-3 break-words whitespace-pre-line">
          <bdi>{visible(reason)}</bdi>
        </blockquote>
      )}
    </div>
  )
}

function OneAction({ one, area, run, times, mayUndo, isPrint }: { one: ActionLeft; area: AreaOfMe; /** Whose page it is. */ run: string; times: Times; mayUndo: boolean; isPrint: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const stand = standOf(texts, one, times.moment)
  const of = one.run?.id ?? run
  const isOpen = one.takenBack === null && one.state === 'unknown' && one.contradiction === null
  return (
    <li data-left={one.id} tabIndex={-1} className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="break-words">
          <bdi id={id} className="font-medium">{nameOfAction(one)}</bdi>
          {stand !== null && ` · ${stand}`}
        </p>
        <p className="flex flex-wrap gap-x-4 print:hidden">
          {!isPrint && maySee({ needs: 'actions.get' }, area.roles) && (
            <Link to={areaPath(area.id, 'runs', of, 'actions', one.id)} aria-describedby={id} className="underline underline-offset-2">
              {t(mayUndo && canBeTakenBack(one) ? 'runs.behind.takeBack' : 'runs.actions.open')}
            </Link>
          )}
          {!isPrint && isOpen && maySee({ needs: 'unknown_results.get' }, area.roles) && (
            <Link to={areaPath(area.id, 'inbox', 'unknown', one.id)} aria-describedby={id} className="underline underline-offset-2">
              {t('undo.toUnknown')}
            </Link>
          )}
          {one.run && (
            <Link to={areaPath(area.id, 'runs', one.run.id)} className="min-w-0 break-words underline underline-offset-2">
              {t('runs.actions.run', { run: visible(nameOfRun(one.run)) })}
            </Link>
          )}
        </p>
      </div>
      <p className="text-secondary">
        <time dateTime={one.at}>{times.moment(one.at)}</time>
      </p>
    </li>
  )
}
