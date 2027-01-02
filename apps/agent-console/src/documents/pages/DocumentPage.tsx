/**
 * One document: what is approved of it, its text as an agent gets it, and the word of its owner. The text is read once, with the account of
 * the person, and never changes by itself: they would approve something that they have not read.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../../api/client.ts'
import { LongText, OutsideBox } from '../../inbox/pages/Values.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost, useLostRemoval } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Lingers } from '../../ui/Lingers.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page, Waiting } from '../../ui/Page.tsx'
import { Question } from '../../ui/Question.tsx'
import { dayIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { type ApprovedDocument, approvalOf, firstWritten, type Missing, MISSING, type ReadDocument, type Written } from '../form.ts'
import { SLOW_MS } from './DocumentList.tsx'
import { About, Refused, StateLine } from './parts.tsx'

interface Name {
  area: string
  connection: string
  page: string
}
type Reading = { is: 'busy' } | { is: 'read'; document: ReadDocument } | { is: 'refused'; error: ApiError | null }
type Deed = 'approved' | 'withdrawn' | null

export function DocumentPage(name: Name) {
  const { area, connection, page } = name
  const { t } = useTexts()
  const { client } = useConsole()
  const known = useAnswer('pages.list', { params: { area } })
  const { pages = [], owners = [] } = known.data ?? {}
  const approved = pages.find((one) => one.connection === connection && one.page === page)
  const [reading, setReading] = useState<Reading>({ is: 'busy' })
  const [round, setRound] = useState(0)
  const [last, setLast] = useState<{ deed: 'approved' | 'withdrawn' } | null>(null)
  const mayRead = owners.length > 0
  useEffect(() => {
    if (!mayRead) return
    const over = new AbortController()
    setReading({ is: 'busy' })
    client('pages.read', { params: { area }, query: { connection, page } }, { signal: over.signal, timeoutMs: SLOW_MS }).then(
      (document) => !over.signal.aborted && setReading({ is: 'read', document }),
      (error: unknown) => !over.signal.aborted && setReading({ is: 'refused', error: error instanceof ApiError ? error : null }),
    )
    return () => over.abort()
  }, [client, area, connection, page, mayRead, round])
  const readAgain = (): void => {
    setLast(null)
    setRound(round + 1)
  }
  const document = reading.is === 'read' ? reading.document : null
  const done = async (deed: Deed): Promise<void> => {
    setLast(null)
    await known.refresh()
    if (deed === null) return
    setLast({ deed })
    // the button that was pressed is gone, or it says something else now
    window.document.querySelector<HTMLElement>('main h1')?.focus()
  }
  const [onWithdrawn, onLost] = useLostRemoval<{ id: string }>(`${area} ${connection} ${page}`, known.at, () => !known.data || approved !== undefined, () => void done('withdrawn'))
  return (
    <Page title={visible(document?.title ?? approved?.title ?? t('documents.one'))} known={known}>
      <Said when={last} className="mb-4 max-w-3xl empty:hidden">
        {last && <Notice kind="good">{t(`documents.done.${last.deed}`)}</Notice>}
      </Said>
      {approved && <Approval approved={approved} name={name} at={known.at} onWithdrawn={() => onWithdrawn({ id: page })} onLost={() => onLost({ id: page })} refresh={() => done(null)} />}
      {!mayRead && !approved && <Notice>{t('documents.notForYou')}</Notice>}
      {mayRead && (
        <>
          {reading.is === 'busy' && <Waiting label={t('documents.reads')} />}
          {reading.is === 'refused' && (
            <div className="max-w-3xl space-y-3">
              <Refused error={reading.error} area={area} connection={connection} />
              <Button onClick={readAgain}>{t('documents.readAgain')}</Button>
            </div>
          )}
          {document && <Text document={document} />}
          {document && <Decide key={`${round} ${document.version}`} name={name} document={document} owners={owners} before={approved} at={known.at} readAgain={readAgain} done={done} />}
        </>
      )}
      <p className="mt-6">
        <Link to={areaPath(area, 'pages')} className="underline underline-offset-2">
          {t('documents.toList')}
        </Link>
      </p>
    </Page>
  )
}

/** What holds now, and the way to end it. `at`: when that came. `onLost`: no answer came, so what holds next says whether it was ended. */
function Approval({ approved, name: { area, connection, page }, at, onWithdrawn, onLost, refresh }: { approved: ApprovedDocument; name: Name; at: number | null; onWithdrawn(): void; onLost(): void; refresh(): Promise<void> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | Lost | ApiError>('idle')
  const wasAsked = useRef(false)
  const withdraw = async (): Promise<void> => {
    setState('sends')
    try {
      await client('pages.withdraw', { params: { area }, query: { connection, page } })
      onWithdrawn()
    } catch (error) {
      const failure = failureOf(error)
      setState(failure)
      if (failure instanceof Lost) onLost()
      await refresh()
    }
  }
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl rounded-lg border bg-paper px-4 py-3">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('documents.approval')}
      </h2>
      <StateLine page={approved} />
      {approved.newerVersion !== null && approved.newerAt !== null && (
        <p className="text-label break-words">{t('documents.newer', { version: visible(approved.newerVersion), day: dayIn(language, approved.newerAt.slice(0, 10)) })}</p>
      )}
      <About page={approved} />
      {approved.mayWithdraw && (
        <div className="mt-3">
          <Lingers isShown={state === 'idle'}>
            <Button
              autoFocus={wasAsked.current}
              onClick={() => {
                wasAsked.current = true
                setState('asks')
              }}
            >
              {t('documents.withdraw')}
            </Button>
          </Lingers>
          <Lingers isShown={state !== 'idle'}>
            <Question text={t('documents.withdraw.more')} sure={t('documents.withdraw.sure')} isSending={state === 'sends'} onSure={() => void withdraw()} onBack={() => setState('idle')} />
          </Lingers>
          <div role="alert" className="mt-3 empty:hidden">
            {state instanceof Lost && <NoAnswer text="documents.unsure" at={at} lost={state} />}
            {state instanceof ApiError && <Refused error={state} area={area} connection={connection} />}
          </div>
        </div>
      )}
    </section>
  )
}

/** It comes from outside: only text, in a box that says so. */
function Text({ document: { title, address, version, changedAt, isDraft, parts, connection } }: { document: ReadDocument }) {
  const { t, language } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className="mb-6 max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('documents.text')}
      </h2>
      <p className="mb-2 text-label break-words text-secondary">
        {t('documents.version', { version: visible(version) })}
        {changedAt !== null && ` · ${t('documents.changed', { day: dayIn(language, changedAt.slice(0, 10)) })}`}
        {/^https?:\/\//.test(address) && (
          <>
            {' · '}
            <a href={address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('documents.open', { connection })}
            </a>
          </>
        )}
      </p>
      {isDraft && (
        <div className="mb-3">
          <Notice kind="bad">{t('documents.isDraft')}</Notice>
        </div>
      )}
      <OutsideBox source={visible(title)} note={t('documents.outside')}>
        {parts.length === 0 && <p className="text-secondary">{t('documents.empty')}</p>}
        <ul className="space-y-3">
          {parts.map(({ place, text }, index) => (
            <li key={index}>
              {place !== '' && <p className="font-medium break-words">{visible(place)}</p>}
              <LongText text={text} label={place} />
            </li>
          ))}
        </ul>
      </OutsideBox>
    </section>
  )
}

/** The day of the person, as their calendar has it. */
const today = (): string => {
  const now = new Date(serverNow())
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function Decide({ name: { area, connection, page }, document, owners, before, at, readAgain, done }: { name: Name; document: ReadDocument; owners: string[]; before: ApprovedDocument | undefined; at: number | null; readAgain(): void; done(deed: Deed): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [written, setWritten] = useState<Written>(() => firstWritten(today(), owners, before))
  const [missing, setMissing] = useState<Missing | null>(null)
  const [state, setState] = useState<'idle' | 'sends' | Lost | ApiError>('idle')
  /** The approval that was there when this one was sent. */
  const [replaced, setReplaced] = useState<string | null>(null)
  const isThere = state instanceof Lost && isHeard(at, state.since) && before?.version === document.version && before.approvedAt !== replaced
  useEffect(() => {
    if (!isThere) return
    setState('idle')
    void done('approved')
  }, [isThere])
  const change = (more: Partial<Written>): void => setWritten({ ...written, ...more })
  const changeCase = (at: number, more: Partial<Written['cases'][number]>): void => change({ cases: written.cases.map((one, index) => (index === at ? { ...one, ...more } : one)) })
  if (document.isDraft || document.version === 'unknown') return <p className="max-w-prose">{t('documents.refused.notUsable')}</p>
  const ofOthers = before !== undefined && !owners.includes(before.owner)
  if (ofOthers) return <p className="max-w-prose">{t('documents.refused.ofOthers')}</p>

  const send = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (state === 'sends') return
    const approval = approvalOf(written, today())
    if ('missing' in approval) return setMissing(approval.missing)
    setMissing(null)
    setReplaced(before?.approvedAt ?? null)
    setState('sends')
    try {
      await client('pages.approve', { params: { area }, body: { connection, page, version: document.version, ...approval } }, { timeoutMs: SLOW_MS })
      setState('idle')
      await done('approved')
    } catch (error) {
      setState(failureOf(error))
      await done(null)
    }
  }
  return (
    <section aria-labelledby={id} className="max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t(before ? 'documents.approveAgain' : 'documents.approve')}
      </h2>
      <p className="mb-3 max-w-prose text-label">{t('documents.approve.more', { version: visible(document.version) })}</p>
      <form onSubmit={(event) => void send(event)} noValidate className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <label className="basis-56 text-label">
            <span className="mb-1 block font-medium">{t('documents.form.owner')}</span>
            <select value={written.owner} onChange={(event) => change({ owner: event.target.value })} className={FIELD}>
              {owners.map((owner) => (
                <option key={owner}>{owner}</option>
              ))}
            </select>
          </label>
          {(['from', 'until'] as const).map((field) => (
            <label key={field} className="basis-40 text-label">
              <span className="mb-1 block font-medium">{t(`documents.form.${field}`)}</span>
              <input type="date" value={written[field]} aria-invalid={missing === field || (field === 'until' && (missing === 'order' || missing === 'over'))} aria-describedby={missing === null ? undefined : `${id}-missing`} onChange={(event) => change({ [field]: event.target.value })} className={FIELD} />
            </label>
          ))}
        </div>
        <fieldset>
          <legend className="text-label font-medium">{t('documents.form.cases')}</legend>
          <p className="mb-2 max-w-prose text-label text-secondary">{t('documents.form.cases.more')}</p>
          {written.cases.map(({ field, values }, at) => (
            <div key={at} className="mb-2 flex flex-wrap items-end gap-3">
              <label className="basis-40 text-label">
                <span className="mb-1 block">{t('documents.form.field')}</span>
                <input value={field} maxLength={100} spellCheck={false} onChange={(event) => changeCase(at, { field: event.target.value })} className={FIELD} />
              </label>
              <label className="min-w-0 flex-1 basis-48 text-label">
                <span className="mb-1 block">{t('documents.form.values')}</span>
                <input value={values} maxLength={2000} spellCheck={false} onChange={(event) => changeCase(at, { values: event.target.value })} className={FIELD} />
              </label>
              <Button aria-label={t('documents.form.removeCase', { number: at + 1 })} onClick={() => change({ cases: written.cases.filter((_, index) => index !== at) })}>
                {t('documents.form.remove')}
              </Button>
            </div>
          ))}
          {written.cases.length < 10 && <Button onClick={() => change({ cases: [...written.cases, { field: '', values: '' }] })}>{t('documents.form.addCase')}</Button>}
        </fieldset>
        <label className="block text-label">
          <span className="mb-1 block font-medium">{t('documents.form.note')}</span>
          <textarea rows={2} maxLength={2000} value={written.note} onChange={(event) => change({ note: event.target.value })} className={FIELD} />
        </label>
        <div role="alert" className="space-y-3 empty:hidden">
          {missing !== null && <p id={`${id}-missing`} className="text-label font-medium text-destructive">{t(MISSING[missing])}</p>}
          {state instanceof Lost && !isThere && <NoAnswer text="documents.unsure" at={at} lost={state} />}
          {state instanceof ApiError && <Refused error={state} area={area} connection={connection} />}
          {state instanceof ApiError && state.reason === 'changed' && <Button onClick={readAgain}>{t('documents.readNew')}</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" look="main" disabled={state === 'sends'}>
            {t('documents.approve.go', { version: visible(document.version) })}
          </Button>
          {state === 'sends' && <span className="text-label text-secondary">{t('reason.sends')}</span>}
        </div>
      </form>
    </section>
  )
}
