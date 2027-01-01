/** A model reads documents for facts (KBS-9): which ones nobody has read yet, the most that it may cost, how far it is, and what stands in its way. */
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'
import { useId, useRef, useState } from 'react'
import { dollarsIn } from '../../agents/words.ts'
import { inWords } from '../../i18n/in-words.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { type FactReading, type FactsView, WAITS } from '../facts.ts'
import { money } from '../searching.ts'
import { makerName, type OneBase } from '../words.ts'
import { useAct } from './act.tsx'
import { Refused } from './Refused.tsx'

interface ReadingsProps {
  area: string
  base: OneBase
  view: FactsView
  known: Shown<FactsView>
}
const TONES: Record<FactReading['state'], PillTone> = { open: 'info', paused: 'bad', done: 'good', stopped: 'none' }
/** What people and programs bring themselves. */
const BY_HAND = 'hand'
const MOST_USD = 10_000

export function Readings({ area, base, view, known }: ReadingsProps) {
  const { t, language } = useTexts()
  const id = useId()
  const { may, readings, toRead, counts, hasModel, sources } = view
  if (!may.read) return counts.approved === 0 ? <p className="text-label text-secondary">{t('bases.facts.none')}</p> : null
  const [last, ...before] = readings
  const isOpen = last?.state === 'open' || last?.state === 'paused'
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  const documents = toRead.reduce((sum, one) => sum + one.documents, 0)
  return (
    <section aria-labelledby={id} data-readings="" className="max-w-3xl space-y-3 border-t border-subtle pt-5">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('bases.facts.reading')}
      </h2>
      {last && <OneReading area={area} base={base} reading={last} known={known} />}
      {documents === 0 ? (
        <p className="text-label text-secondary">{t(base.inUse === 0 ? 'bases.documents.none' : 'bases.facts.reading.all')}</p>
      ) : (
        <>
          <p className="text-label">{t('bases.facts.reading.left', { count: documents, number: number(documents) })}</p>
          <ul className="list-disc space-y-1 ps-5 text-label text-secondary">
            {toRead.map((one) => (
              <li key={one.source ?? BY_HAND} className="wrap-anywhere">
                {t('bases.facts.reading.source', { source: visible(sources.find(({ id }) => id === one.source)?.title ?? t('bases.facts.byHand')), documents: t('bases.facts.reading.documents', { count: one.documents, number: number(one.documents) }), words: t('bases.facts.reading.words', { count: one.words, number: number(one.words) }) })}
              </li>
            ))}
          </ul>
          {!hasModel && <Notice>{t('bases.facts.why.noModel')}</Notice>}
          {!isOpen && hasModel && <Begin area={area} base={base} view={view} known={known} />}
        </>
      )}
      {before.length > 0 && (
        <details className="text-label">
          <summary className="cursor-pointer font-medium pointer-coarse:py-3">{t('bases.facts.reading.before')}</summary>
          <ul className="mt-2 space-y-2">
            {before.map((one) => (
              <li key={one.number} className="text-secondary wrap-anywhere">
                <Ended base={base} reading={one} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

/** Which documents, and for how much. */
function Begin({ area, base, view, known }: ReadingsProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [usd, setUsd] = useState('5')
  const [wrong, setWrong] = useState<'sources' | 'usd' | null>(null)
  const seen = useRef(0)
  const keyOf = (source: string | null): string => source ?? BY_HAND
  const chosen = view.toRead.map(({ source }) => keyOf(source)).filter((source) => !out.has(source))
  const amount = money(usd)
  return (
    <ReasonDialog
      label={t('bases.facts.reading.begin')}
      look="main"
      title={t('bases.facts.reading.begin')}
      confirm={t('bases.facts.reading.go')}
      reasonLabel={null}
      isForm
      onOpen={() => {
        seen.current = view.readings[0]?.number ?? 0
        setWrong(null)
      }}
      isReady={() => {
        const what = chosen.length === 0 ? 'sources' : amount === null || amount <= 0 || amount > MOST_USD ? 'usd' : null
        setWrong(what)
        return what === null
      }}
      send={() => client('knowledge_facts.read', { params: { area, base: base.id }, body: { sources: chosen.length === view.toRead.length ? null : chosen, mostUsd: amount! } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => (view.readings[0]?.number ?? 0) > seen.current}
      said={() => t('bases.facts.reading.begins')}
      onDone={() => void known.refresh()}
      goesAway
    >
      <p className="text-label">{t('bases.facts.reading.more')}</p>
      <fieldset aria-describedby={wrong === 'sources' ? `${id}-sources` : undefined}>
        <legend className="mb-1 text-label font-medium">{t('bases.facts.reading.which')}</legend>
        {view.toRead.map(({ source, documents }) => (
          <label key={keyOf(source)} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="size-4 shrink-0"
              checked={!out.has(keyOf(source))}
              onChange={({ target }) => {
                const next = new Set(out)
                if (target.checked) next.delete(keyOf(source))
                else next.add(keyOf(source))
                setOut(next)
              }}
            />
            <span className="min-w-0 wrap-anywhere">
              {visible(view.sources.find((one) => one.id === source)?.title ?? t('bases.facts.byHand'))} <span className="text-secondary">{t('bases.facts.reading.documents', { count: documents, number: String(documents) })}</span>
            </span>
          </label>
        ))}
        {wrong === 'sources' && (
          <p id={`${id}-sources`} role="alert" className="mt-1 text-label font-medium text-destructive">
            {t('bases.facts.reading.noSource')}
          </p>
        )}
      </fieldset>
      <Amount id={id} label={t('bases.facts.reading.most')} value={usd} isWrong={wrong === 'usd'} onWrite={setUsd} />
    </ReasonDialog>
  )
}

function Amount({ id, label, value, isWrong, onWrite }: { id: string; label: string; value: string; isWrong: boolean; onWrite(value: string): void }) {
  const { t } = useTexts()
  return (
    <div>
      <label className="block text-label">
        <span className="mb-1 block font-medium">{label}</span>
        <input inputMode="decimal" autoComplete="off" maxLength={10} value={value} aria-invalid={isWrong} aria-describedby={isWrong ? `${id}-usd` : undefined} onChange={(event) => onWrite(event.target.value)} className={`${FIELD} max-w-40`} />
      </label>
      {isWrong && (
        <p id={`${id}-usd`} role="alert" className="mt-1 text-label font-medium text-destructive">
          {t(isUnclear(value.trim()) ? 'inbox.field.unclear' : 'bases.facts.reading.wrongUsd')}
        </p>
      )}
    </div>
  )
}

/** The newest one: how far it is, what it has found, and what somebody can do with it. */
function OneReading({ area, base, reading, known }: { area: string; base: OneBase; reading: FactReading; known: Shown<FactsView> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const act = useAct(known)
  const id = useId()
  const { number, state, why, documents, documentsRead, parts, partsRead, usd, mostUsd, found, approved, known: again, dropped, keptBack, unread } = reading
  const [more, setMore] = useState(clearOf(String(Number(mostUsd) * 2)))
  const [isWrong, setWrong] = useState(false)
  const text = (value: number): string => new Intl.NumberFormat(language).format(value)
  const params = { area, base: base.id, number }
  const last = (now: FactsView): FactReading | undefined => now.readings.find((one) => one.number === number)
  const isOver = state === 'done' || state === 'stopped'
  const isOfMoney = why === 'no_money'
  const pause = (): void => void act.run(() => client('knowledge_facts.change_reading', { params, body: { do: 'pause' } }), { isDone: (now) => last(now)?.state !== 'open', said: t('bases.facts.reading.paused') })
  const end = (): void => void act.run(() => client('knowledge_facts.change_reading', { params, body: { do: 'stop' } }), { isDone: (now) => ['done', 'stopped'].includes(last(now)?.state ?? ''), said: t('bases.facts.reading.ended') })
  const goOn = (): void => {
    const amount = isOfMoney ? money(more) : null
    const wrong = isOfMoney && (amount === null || amount <= Number(usd) || amount > MOST_USD)
    setWrong(wrong)
    if (!wrong) void act.run(() => client('knowledge_facts.change_reading', { params, body: { do: 'go_on', ...(amount !== null && { mostUsd: amount }) } }), { isDone: (now) => last(now)?.state !== 'paused', said: t('bases.facts.reading.goesOn') })
  }
  const notes = [
    again > 0 && t('bases.facts.reading.known', { count: again, number: text(again) }), dropped > 0 && t('bases.facts.reading.dropped', { count: dropped, number: text(dropped) }),
    keptBack > 0 && t('bases.facts.reading.keptBack', { count: keptBack, number: text(keptBack) }), unread > 0 && t('bases.facts.reading.unread', { count: unread, number: text(unread) }),
  ].filter((note) => note !== false)
  return (
    <div data-reading={number} data-state={state} className="space-y-3 rounded-lg border bg-paper p-4 text-label">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={id} className="font-medium">
          {t('bases.facts.reading.progress', { read: text(documentsRead), count: documents, number: text(documents) })}
        </p>
        <Pill tone={TONES[state]}>{t(`bases.facts.reading.state.${state}`)}</Pill>
      </div>
      {!isOver && (
        <div role="progressbar" aria-labelledby={id} aria-valuemin={0} aria-valuemax={Math.max(parts, 1)} aria-valuenow={partsRead} className="h-1.5 overflow-hidden rounded-full bg-fill-selected">
          <div className="h-full rounded-full bg-accent-solid" style={{ width: `${(100 * partsRead) / Math.max(parts, 1)}%` }} />
        </div>
      )}
      <p className="text-secondary">
        {t('bases.facts.reading.found', { count: found, number: text(found) })} {approved > 0 && t('bases.facts.reading.approved', { count: approved, number: text(approved) })} {t('bases.facts.reading.spent', { usd: dollarsIn(language, usd), most: dollarsIn(language, mostUsd) })}
      </p>
      {notes.length > 0 && (
        <ul className="list-disc space-y-1 ps-5 text-secondary">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {why && !isOver && <p className="font-medium">{inWords(t, WAITS, why)}</p>}
      {state === 'paused' && isOfMoney && <Amount id={id} label={t('bases.facts.reading.newMost')} value={more} isWrong={isWrong} onWrite={setMore} />}
      {!isOver && (
        <div className="flex flex-wrap gap-2">
          {state === 'paused' ? (
            <Button look="main" disabled={act.isBusy} onClick={goOn}>
              {t('bases.facts.reading.goOn')}
            </Button>
          ) : (
            <Button disabled={act.isBusy} onClick={pause}>
              {t('bases.facts.reading.pause')}
            </Button>
          )}
          <Button disabled={act.isBusy} onClick={end}>
            {t('bases.facts.reading.end')}
          </Button>
        </div>
      )}
      {act.trouble}
      <p className="text-secondary">{t('bases.facts.reading.by', { name: makerName(texts, reading.by), at: momentIn(language, Date.parse(reading.at), base.timeZone) })}</p>
    </div>
  )
}

/** One that is over, in a line. */
function Ended({ base, reading: { at, by, documentsRead, documents, found, usd } }: { base: OneBase; reading: FactReading }) {
  const texts = useTexts()
  const { t, language } = texts
  const text = (value: number): string => new Intl.NumberFormat(language).format(value)
  return (
    <>
      {momentIn(language, Date.parse(at), base.timeZone)}, {makerName(texts, by)}: {t('bases.facts.reading.progress', { read: text(documentsRead), count: documents, number: text(documents) })} · {t('bases.facts.reading.found', { count: found, number: text(found) })} · {dollarsIn(language, usd)}
    </>
  )
}
