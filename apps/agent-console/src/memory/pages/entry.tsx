/** What the pages of the memory share about one entry: its text, the way to put it right, and what stands there when that was not done. */
import { type ReactNode, useId, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { LongText, OutsideBox } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import type { Weight } from '../weight.ts'
import { fromProgram, kindText } from '../words.ts'
import { SetKind, type SetKindProps, WeightLines } from './Weight.tsx'

const MOST_TEXT = 2000

/** What was to be deleted is gone, whoever did it. `onLost`: no answer came, and it is gone then, or still there. */
export async function isGone(work: Promise<unknown>, onLost: () => void): Promise<void> {
  try {
    await work
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_found') return
    if (!(error instanceof ApiError)) onLost()
    throw error
  }
}

interface Version {
  version: number
  text: string
}

/**
 * The version that a person has before them, from when they opened a dialog about it. A newer one does not take its place while they write: the Runtime
 * refuses what they send then, and they read the entry again.
 */
function useSeen<Of extends Version>(now: Of): [seen: Of, look: () => void] {
  const [seen, setSeen] = useState(now)
  return [seen, () => setSeen(now)]
}

export interface OneText extends Version {
  at: string
  /** Null where nobody may look into it. */
  run: string | null
  case?: string | null
  by: { name: string | null } | null
  /** Such as `agreement`. Null: nobody has said one. */
  kind?: string | null
  /** A program sent it: with which key, and what that system knows since when. */
  program?: { name: string | null; source: string; at: string } | null
  /** A model found it, and this person said yes. */
  agreedBy?: { name: string | null } | null
  reason?: string | null
}

export interface EntryCardProps {
  area: string
  timeZone: string
  number: number
  /** The newest first. */
  versions: readonly OneText[]
  until: string
  /** It has to stay for a legal case. */
  isHeld: boolean
  /** How much it counts today. Null: the area does not weigh its entries. */
  weight?: Weight | null
  /** Whose memory it is, where a page shows entries of several. */
  children?: ReactNode
  /** Null: whoever looks at it may only read. */
  change: {
    /** Null: it is about whoever writes, who has to give no reason. */
    reasonLabel: string | null
    correct(body: { version: number; text: string }, reason: string): Promise<unknown>
    delete(body: { version: number }, reason: string): Promise<unknown>
    /** What it is and how much it counts. Null: the page does not change that. */
    set?: Pick<SetKindProps, 'kinds' | 'send'> | null
  } | null
  /** When the page heard last. */
  at: number | null
  refresh(): void
  /** No answer came to a deletion. */
  onLost?(): void
  onDeleted(): void
}

export function EntryCard({ area, timeZone, number, versions, until, isHeld, weight = null, children, change, at, refresh, onLost = () => undefined, onDeleted }: EntryCardProps) {
  const { t, language } = useTexts()
  const id = useId()
  const [now, ...before] = versions as [OneText, ...OneText[]]
  const [seen, look] = useSeen<Version>(now)
  const failed = (failure: Failure): ReactNode => <NotDone failure={failure} />
  // it is only there for a legal case: no agent reads it any more
  const isOver = isHeld && Date.parse(until) <= Date.now()
  return (
    <li aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} className="text-label font-semibold">
          {t('memory.entry', { entry: `${number}.${now.version}` })}
        </h2>
        {isHeld && <Pill tone="info">{t('memories.held')}</Pill>}
      </div>
      {children}
      <OneVersion area={area} timeZone={timeZone} version={now} isNow />
      {weight !== null && !isOver && <WeightLines weight={weight} isSaid={now.by === null && (now.program ?? null) !== null} timeZone={timeZone} of={id} />}
      {(!isHeld || isOver) && <p className="mt-1 text-label text-secondary">{t(isOver ? 'memories.held.over' : 'memory.until', { at: momentIn(language, Date.parse(until), timeZone) })}</p>}
      {before.length > 0 && (
        <details className="mt-2">
          <summary aria-describedby={id} className="cursor-pointer text-label underline-offset-2 hover:underline">{t('memory.before', { count: before.length })}</summary>
          <ul className="mt-2 space-y-3">
            {before.map((version) => (
              <li key={version.version}>
                <OneVersion area={area} timeZone={timeZone} version={version} />
              </li>
            ))}
          </ul>
        </details>
      )}
      {change && !isOver && (
        <div className="mt-3 flex flex-wrap gap-3">
          <Correct of={id} number={number} now={now} reasonLabel={change.reasonLabel} send={change.correct} at={at} refresh={refresh} />
          {change.set && <SetKind of={id} entry={`${number}.${now.version}`} version={now.version} now={{ kind: now.kind ?? null, importance: weight?.set.importance ?? null, fades: weight?.set.fades ?? null }} {...change.set} at={at} refresh={refresh} />}
          {!isHeld && (
            <ReasonDialog
              label={t('memory.delete')}
              of={id}
              confirmLook="danger"
              title={t('memory.delete.title', { entry: `${number}.${seen.version}` })}
              confirm={t('memory.delete.now')}
              reasonLabel={change.reasonLabel}
              onOpen={look}
              send={(reason) => isGone(change.delete({ version: seen.version }, reason), onLost)}
              failed={failed}
              refresh={refresh}
              at={at}
              said={() => t('memory.delete.done')}
              onDone={onDeleted}
              goesAway
            >
              <p className="text-label">{t('memory.delete.more')}</p>
            </ReasonDialog>
          )}
        </div>
      )}
    </li>
  )
}

interface CorrectProps extends Pick<EntryCardProps, 'number' | 'at' | 'refresh'> {
  /** The id of the heading of the entry. */
  of: string
  now: Version
  reasonLabel: string | null
  send(body: { version: number; text: string }, reason: string): Promise<unknown>
}

function Correct({ of, number, now, reasonLabel, send, at, refresh }: CorrectProps) {
  const { t } = useTexts()
  const [text, setText] = useState(now.text)
  const [seen, look] = useSeen(now)
  const open = (): void => {
    if (seen.version !== now.version) setText(now.text)
    look()
  }
  /** What was sent last. When only the answer got lost, the next version has this text. */
  const [sent, setSent] = useState<Version | null>(null)
  return (
    <ReasonDialog
      label={t('memory.correct')}
      of={of}
      title={t('memory.correct.title', { entry: `${number}.${seen.version}` })}
      confirm={t('memory.correct.now')}
      confirmLook="main"
      reasonLabel={reasonLabel}
      isForm={reasonLabel === null}
      onOpen={open}
      send={(reason) => {
        setSent({ version: seen.version, text: text.trim() })
        return send({ version: seen.version, text }, reason)
      }}
      failed={(failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => sent !== null && now.version > sent.version && now.text === sent.text}
      said={() => t('memory.correct.done')}
      onDone={refresh}
    >
      <p className="text-label">{t('memory.correct.more')}</p>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('memory.text')}</span>
        <textarea rows={4} required maxLength={MOST_TEXT} value={text} onChange={(event) => setText(event.target.value)} className={FIELD} />
      </label>
    </ReasonDialog>
  )
}

/** A model or a person wrote the text: it is only text, in a box that says so. */
function OneVersion({ area, timeZone, version: { version, text, at, run, case: key = null, by, kind = null, program = null, agreedBy = null, reason = null }, isNow = false }: { area: string; timeZone: string; version: OneText; isNow?: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const moment = momentIn(language, Date.parse(at), timeZone)
  const byProgram = (name: string | null): string => (name === null ? t('memory.byProgram.gone', { at: moment }) : t('memory.byProgram', { name: visible(name), at: moment }))
  const who = by !== null ? t('memory.byPerson', { who: by.name === null ? t('shell.somebody') : visible(by.name), at: moment }) : program !== null ? byProgram(program.name) : t('memory.byAgent', { at: moment })
  return (
    <>
      <OutsideBox source={isNow ? who : `${version}: ${who}`}>
        <LongText text={text} label={t('memory.text')} />
      </OutsideBox>
      {(kind !== null || program !== null) && (
        <p className="mt-1 flex flex-wrap gap-2 text-label">
          {kind !== null && <Pill tone="good">{kindText(texts, kind)}</Pill>}
          {program !== null && <Pill tone="info">{fromProgram(texts, program, timeZone)}</Pill>}
        </p>
      )}
      {reason !== null && <p className="mt-1 text-label break-words">{t('memory.why', { reason: visible(reason) })}</p>}
      {agreedBy !== null && <p className="mt-1 text-label break-words">{t('memories.waits.agreed', { who: agreedBy.name === null ? t('shell.somebody') : visible(agreedBy.name) })}</p>}
      {key !== null && <p className="mt-1 text-label break-words text-secondary">{t('memories.mine.case', { key: visible(key) })}</p>}
      {run !== null && (
        <p className="mt-1 text-label">
          <Link to={areaPath(area, 'runs', run)} className="underline underline-offset-2">
            {t('memory.run')}
          </Link>
        </p>
      )}
    </>
  )
}

const REFUSED = { changed: 'memory.refused.changed', hidden: 'memory.refused.hidden', held: 'memories.refused.held', harmful: 'memories.refused.harmful', marked: 'memories.refused.marked' } as const

export function NotDone({ failure: { error, isHeard } }: { failure: Pick<Failure, 'error' | 'isHeard'> }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad" title={t(isHeard ? 'shell.notDone' : 'documents.unsure')} />
  if (error.reason !== null && Object.hasOwn(REFUSED, error.reason)) return <Notice kind="bad" title={t(REFUSED[error.reason as keyof typeof REFUSED])} />
  return <ErrorWords error={error} />
}
