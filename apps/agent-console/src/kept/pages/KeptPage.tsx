/** One value that a workflow keeps between its runs: what it is now, who changed it, and for operators the ways to put it right and to delete it. */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { durationText } from '../../agents/duration.ts'
import { ApiError } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { OutsideBox, Values } from '../../inbox/pages/Values.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { timesIn } from '../../runs/times.ts'
import { inputOf, placeFor, placesOf, type Draft } from '../../starts/input.ts'
import { InputFields } from '../../starts/pages/InputFields.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { fieldProblem } from '../../ui/FormField.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { draftOf, formOf } from '../draft.ts'
import { fieldsIn, inOneLine, keptName, workflowName, type OneKept } from '../words.ts'

type Change = OneKept['changes'][number]
const MOST_ENTRY = 10_000

/** What was to be deleted is gone, whoever did it. `onLost`: no answer came, and it is gone then, or still there. */
async function isGone(work: Promise<unknown>, onLost: () => void): Promise<void> {
  try {
    await work
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_found') return
    if (!(error instanceof ApiError)) onLost()
    throw error
  }
}

const shapeOf = ({ shape }: OneKept): DataSchema | null => (shape?.schema ?? null) as DataSchema | null

export function KeptPage({ area: { id: area, roles }, id }: { area: AreaOfMe; id: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, address } = useConsole()
  const params = { area, kept: id }
  const known = useAnswer('kept.get', { params })
  const { data } = known
  const mayChange = (API_ROUTES['kept.correct'].roles as readonly string[]).some((role) => roles.includes(role))
  const refresh = (): void => void known.refresh()
  const toList = (): void => address.go(areaPath(area, 'memory', 'values'))
  const [isUnsure, setUnsure] = useState(false)
  // the answer to a deletion got lost, and nothing is there any more: it was done
  const wasDeleted = isUnsure && known.error?.code === 'not_found'
  useEffect(() => {
    if (wasDeleted) toList()
  }, [wasDeleted])
  // it was on this page a moment ago: its last entry is taken out, its time is over, or somebody has deleted it
  const wasThere = useRef(false)
  if (data) wasThere.current = true
  const isGoneNow = wasThere.current && known.error?.code === 'not_found'
  const isLong = data !== undefined && data.entries !== null
  return (
    <Page
      title={data ? keptName(texts, data) : t('keeps.title')}
      known={isGoneNow ? undefined : known}
      actions={
        data && mayChange ? (
          <div className="flex flex-wrap gap-3">
            {!isLong && data.shape !== null && <Correct key={id} params={params} kept={data} at={known.at} refresh={refresh} />}
            <Delete params={params} kept={data} at={known.at} refresh={refresh} onLost={() => setUnsure(true)} onDone={toList} />
          </div>
        ) : undefined
      }
    >
      {isGoneNow && <Notice>{t('keeps.gone')}</Notice>}
      {data && (
        <div className="max-w-3xl space-y-6">
          <div className="space-y-1">
            <p className="break-words text-secondary">{t('keeps.of', { workflow: workflowName(data), package: data.package })}</p>
            {data.shape?.description && <p className="break-words whitespace-pre-line">{visible(data.shape.description)}</p>}
          </div>
          {data.shape === null && <Notice>{t(mayChange ? 'keeps.unused' : 'keeps.unused.auditor')}</Notice>}
          <section aria-labelledby="kept-now">
            <h2 id="kept-now" className="mb-2 text-label-lg font-semibold">
              {t('keeps.now')}
            </h2>
            {isLong ? <LongList params={params} kept={data} mayChange={mayChange} at={known.at} refresh={refresh} /> : <Now kept={data} />}
            <p className="mt-2 text-label text-secondary">
              {t(isLong ? 'keeps.until.long' : 'keeps.until', { at: momentIn(language, Date.parse(data.until)) })}
              {data.shape && ` ${t(isLong ? 'keeps.keep.long' : 'keeps.keep', { time: durationText(texts, data.shape.keep) ?? data.shape.keep })}`}
            </p>
          </section>
          <section aria-labelledby="kept-changes">
            <h2 id="kept-changes" className="mb-2 text-label-lg font-semibold">
              {t('keeps.changes')}
            </h2>
            {data.changes.length === 0 ? (
              <p className="text-label text-secondary">{t(isLong ? 'keeps.changes.none.long' : 'keeps.changes.none')}</p>
            ) : (
              <ol className="divide-y divide-subtle rounded-lg border bg-paper">
                {data.changes.map((change) => (
                  <li key={change.version} className="px-4 py-3 text-label">
                    <OneChange area={area} change={change} isLong={isLong} schema={shapeOf(data)} />
                  </li>
                ))}
              </ol>
            )}
            {data.changes.length >= 50 && <p className="mt-2 text-label text-secondary">{t('keeps.changes.last', { count: data.changes.length })}</p>}
          </section>
        </div>
      )}
      <p className="mt-6">
        <Link to={areaPath(area, 'memory', 'values')} className="underline underline-offset-2">
          {t('keeps.toList')}
        </Link>
      </p>
    </Page>
  )
}

/** A run or a person wrote it: it is only a value, in a box that says so. */
function Now({ kept }: { kept: OneKept }) {
  const { t, language } = useTexts()
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const times = useMemo(() => timesIn(language, zone, kept.changedAt, kept.until), [language, zone, kept.changedAt, kept.until])
  return (
    <OutsideBox source={t('keeps.changedAt', { at: momentIn(language, Date.parse(kept.changedAt)) })}>
      <Values value={kept.value} fields={fieldsIn(shapeOf(kept))} times={times} />
    </OutsideBox>
  )
}

/** Of a long list only digests are kept: a person asks for one entry. */
function LongList({ params, kept, mayChange, at, refresh }: { params: { area: string; kept: string }; kept: OneKept; mayChange: boolean; at: number | null; refresh(): void }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const count = kept.entries!
  /** Which version the page knew when the person began to take the entry out. */
  const before = useRef(kept.version)
  const [entry, setEntry] = useState('')
  const [isAsking, setAsking] = useState(false)
  const [found, setFound] = useState<{ entry: string; wasThere: boolean } | null>(null)
  const [error, setError] = useState<ApiError | 'lost' | null>(null)
  const look = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const asked = entry.trim()
    if (asked === '' || isAsking) return
    setAsking(true)
    setError(null)
    setFound(null)
    try {
      setFound({ entry: asked, ...(await client('kept.look', { params, body: { entry: asked } })) })
    } catch (problem) {
      setError(problem instanceof ApiError ? problem : 'lost')
    } finally {
      setAsking(false)
    }
  }
  return (
    <div className="space-y-3">
      <p>{t('keeps.entries.now', { count, number: new Intl.NumberFormat(language).format(count) })}</p>
      <form role="search" onSubmit={(event) => void look(event)} className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-64 text-label">
          <span className="mb-1 block text-secondary">{t('keeps.look')}</span>
          <input type="search" required maxLength={MOST_ENTRY} value={entry} aria-describedby={`${id}-hint`} onChange={(event) => setEntry(event.target.value)} className={FIELD} />
        </label>
        <Button type="submit" disabled={isAsking}>
          {t('keeps.look.now')}
        </Button>
      </form>
      <p id={`${id}-hint`} className="text-label text-secondary">
        {t('keeps.look.hint')}
      </p>
      <Said when={found} className="font-medium break-words empty:hidden">
        {found && t(found.wasThere ? 'keeps.look.there' : 'keeps.look.not', { entry: visible(found.entry) })}
      </Said>
      <div role="alert" className="empty:hidden">
        {error === 'lost' ? <Notice kind="bad" title={t('keeps.look.lost')} /> : error && <ErrorWords error={error} />}
      </div>
      {found?.wasThere && mayChange && (
        <ReasonDialog
          label={t('keeps.drop')}
          confirmLook="danger"
          title={t('keeps.drop.title')}
          confirm={t('keeps.drop.now')}
          reasonLabel={t('memory.reason')}
          send={(reason) => client('kept.delete_entry', { params, body: { entry: found.entry, reason } })}
          failed={(failure) => <NotDone failure={failure} />}
          refresh={refresh}
          at={at}
          onOpen={() => (before.current = kept.version)}
          hasArrived={({ reason }) => kept.changes.some((change) => change.version > before.current && change.by !== null && change.reason === reason)}
          said={() => t('keeps.drop.done')}
          onDone={() => {
            setFound(null)
            refresh()
          }}
          goesAway
        >
          <p className="text-label break-words">{t('keeps.drop.more', { entry: visible(found.entry) })}</p>
        </ReasonDialog>
      )}
    </div>
  )
}

interface ChangeProps {
  params: { area: string; kept: string }
  kept: OneKept
  /** When the page heard last. */
  at: number | null
  refresh(): void
}

/**
 * The form begins with the value that the person has before them when they open it. A newer one does not take its place while they write: the Runtime
 * refuses what they send then, and they read the value again.
 */
function Correct({ params, kept, at, refresh }: ChangeProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const [seen, setSeen] = useState(kept)
  const form = formOf(shapeOf(seen)!, t('keeps.correct.value'))
  const draftFor = ({ value }: OneKept): Draft => ({ value: draftOf(form.properties.value!, value) })
  const [draft, setDraft] = useState<Draft>(() => draftFor(kept))
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map())
  /** What was sent last. When only the answer got lost, the next version has this value. */
  const [sent, setSent] = useState<{ version: number; value: unknown } | null>(null)
  const isAsSent = (value: unknown): boolean => JSON.stringify(value) === JSON.stringify(sent?.value)
  const open = (): void => {
    if (seen.version !== kept.version) setDraft(draftFor(kept))
    setProblems(new Map())
    setSeen(kept)
  }
  const isReady = (): boolean => {
    const { unclear } = inputOf(form, draft)
    setProblems(new Map(unclear.map((place) => [place, t('inbox.field.unclear')])))
    return unclear.length === 0
  }
  const send = async (reason: string): Promise<void> => {
    const { value } = inputOf(form, draft).input
    setSent({ version: seen.version, value })
    try {
      await client('kept.correct', { params, body: { version: seen.version, value, reason } })
    } catch (error) {
      if (error instanceof ApiError) {
        const places = placesOf(form, draft)
        const found = new Map<string, string>()
        for (const { field, code = 'not_possible', message } of error.fields) {
          const place = placeFor(places, { field, code })
          if (place !== null && !found.has(place)) found.set(place, code === 'kept_too_long' ? t('keeps.refused.tooLong') : fieldProblem(texts, code, places.get(place), message))
        }
        setProblems(found)
      }
      throw error
    }
  }
  return (
    <ReasonDialog
      label={t('memory.correct')}
      look="main"
      title={t('keeps.correct.title', { name: keptName(texts, seen) })}
      confirm={t('memory.correct.now')}
      reasonLabel={t('memory.reason')}
      isForm
      isReady={isReady}
      onOpen={open}
      send={send}
      failed={(failure) => (problems.size > 0 ? <Notice kind="bad" title={t('keeps.refused.shape')} /> : <NotDone failure={failure} />)}
      refresh={refresh}
      at={at}
      hasArrived={() => sent !== null && kept.version > sent.version && isAsSent(kept.value)}
      said={() => t('keeps.correct.done')}
      onDone={refresh}
    >
      <p className="text-label">{t('keeps.correct.more')}</p>
      <InputFields
        schema={form} draft={draft} onWrite={setDraft} problems={problems} isOff={false} desk={null}
        forget={(place) => setProblems((all) => new Map([...all].filter(([one]) => !one.startsWith(`${place}.`))))}
      />
    </ReasonDialog>
  )
}

function Delete({ params, kept, at, refresh, onLost, onDone }: ChangeProps & { onLost(): void; onDone(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  // nobody deletes a value that they have not read. A long list grows while somebody looks at it, and nobody reads it
  const [version, setVersion] = useState(kept.version)
  const isLong = kept.entries !== null
  return (
    <ReasonDialog
      label={t('memory.delete')}
      confirmLook="danger"
      title={t('keeps.delete.title', { name: keptName(texts, kept) })}
      confirm={t('memory.delete.now')}
      reasonLabel={t('memory.reason')}
      onOpen={() => setVersion(kept.version)}
      send={(reason) => isGone(client('kept.delete', { params, body: { version: isLong ? null : version, reason } }), onLost)}
      failed={(failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      said={() => t('keeps.delete.done')}
      onDone={onDone}
      goesAway
    >
      <p className="text-label">{t(isLong ? 'keeps.delete.more.long' : 'keeps.delete.more')}</p>
    </ReasonDialog>
  )
}

function OneChange({ area, change: { does, before, after, wasThere, at, run, by, reason }, isLong, schema }: { area: string; change: Change; isLong: boolean; schema: DataSchema | null }) {
  const texts = useTexts()
  const { t, language } = texts
  const isEntry = isLong || wasThere !== null
  const who = by === null ? 'run' : 'person'
  const what = isEntry ? (does === 'put' ? 'put' : 'takeOut') : does === 'forget' ? 'forget' : does === 'add' ? 'add' : who === 'person' ? 'correct' : 'set'
  const fields = fieldsIn(schema)
  const line = (value: unknown): ReactNode => <bdi className="font-medium break-words">{inOneLine(texts, { value, entries: null }, fields)}</bdi>
  const entry = does === 'put' ? after : before
  return (
    <>
      <p className="break-words text-secondary">
        {t(`keeps.did.${what}`, { who: by === null ? t('keeps.did.aRun') : by.name === null ? t('shell.somebody') : visible(by.name), at: momentIn(language, Date.parse(at)) })}
        {run !== null && (
          <>
            {' '}
            <Link to={areaPath(area, 'runs', run)} className="whitespace-nowrap underline underline-offset-2">
              {t('keeps.toRun')}
            </Link>
          </>
        )}
      </p>
      {isEntry ? (
        <>
          {entry !== null && <p>{line(entry)}</p>}
          {wasThere !== null && wasThere === (does === 'put') && <p className="text-secondary">{t(does === 'put' ? 'keeps.did.wasThere' : 'keeps.did.wasNotThere')}</p>}
        </>
      ) : (
        <dl className="mt-1 space-y-0.5">
          {before !== null && <Side name={t('keeps.before')}>{line(before)}</Side>}
          <Side name={t('keeps.after')}>{after === null ? t('keeps.nothingLeft') : line(after)}</Side>
        </dl>
      )}
      {reason !== null && <p className="mt-1 break-words">{t('memory.why', { reason: visible(reason) })}</p>}
    </>
  )
}

const Side = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex min-w-0 gap-x-2">
    <dt className="shrink-0 text-secondary">{name}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
)

const REFUSED = { changed: 'keeps.refused.changed', unused: 'keeps.refused.unused', hidden: 'keeps.refused.hidden', harmful: 'keeps.refused.harmful', marked: 'keeps.refused.marked' } as const

function NotDone({ failure: { error, isHeard } }: { failure: Pick<Failure, 'error' | 'isHeard'> }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad" title={t(isHeard ? 'shell.notDone' : 'documents.unsure')} />
  if (error.reason && Object.hasOwn(REFUSED, error.reason)) return <Notice kind="bad" title={t(REFUSED[error.reason as keyof typeof REFUSED])} />
  return <ErrorWords error={error} />
}
