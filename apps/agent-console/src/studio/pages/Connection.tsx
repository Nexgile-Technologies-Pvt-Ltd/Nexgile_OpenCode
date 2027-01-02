/** With whom in Studio this Runtime is connected. The code comes from the page "Runtimes" there, and this Runtime calls Studio with it. */
import { type FormEvent, type MutableRefObject, useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { agoIn, momentIn } from '../../ui/time.ts'
import type { OnPage, StudioPage } from '../words.ts'
import { Refused, RefusedWords } from './Refused.tsx'

/** Studio can take a quarter of a minute to answer, and the Runtime waits for it. */
const LONGEST_MS = 60_000
/** A clock that is so far off is worth a word. The connection works all the same. */
const FAR_OFF_MS = 60_000

export function Connection({ area, page, known }: OnPage) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  const { connection, mayDecide } = page
  const mayConnect = connection === null || connection.refused !== null
  /** This person has sent a code. The form goes away as soon as the page hears that the two are connected, also when the answer itself got lost. */
  const wasSent = useRef(false)
  useEffect(() => {
    if (mayConnect || !wasSent.current) return
    wasSent.current = false
    heading.current?.focus()
    voice.say(t('studio.connect.done', { organization: visible(connection.organization) }))
  }, [mayConnect])
  return (
    <section aria-labelledby="studio-connection">
      <h2 ref={heading} id="studio-connection" tabIndex={-1} className="mb-2 text-label-lg font-semibold">
        {t('studio.connection')}
      </h2>
      <div className="space-y-4 rounded-lg border bg-paper px-4 py-4">
        {connection ? <Connected connection={connection} /> : <p>{t('studio.connection.none')}</p>}
        {mayDecide && mayConnect && <Connect area={area} page={page} known={known} wasSent={wasSent} />}
        {mayDecide && connection && <Leave area={area} page={page} known={known} />}
      </div>
    </section>
  )
}

function Connected({ connection: { name, organization, connectedAt, connectedBy, heardAt, refused, clockBehindMs, areas } }: { connection: NonNullable<StudioPage['connection']> }) {
  const { t, language } = useTexts()
  const now = useNow()
  return (
    <div className="space-y-1">
      <p className="flex items-baseline gap-2 font-medium">
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${refused === null ? 'bg-success' : 'bg-destructive'}`} />
        <span className="min-w-0 break-words">{t(refused === null ? 'studio.connection.with' : 'studio.connection.over', { organization: visible(organization) })}</span>
      </p>
      <p className="text-label break-words text-secondary">{t('studio.connection.by', { name: visible(name), who: visible(connectedBy), at: momentIn(language, Date.parse(connectedAt)) })}</p>
      {refused === null && <p className="text-label text-secondary">{heardAt === null ? t('studio.connection.notHeard') : t('studio.connection.heard', { ago: agoIn(language, now - Date.parse(heardAt)) })}</p>}
      {Math.abs(clockBehindMs) >= FAR_OFF_MS && <p className="text-label">{t(clockBehindMs > 0 ? 'studio.connection.slow' : 'studio.connection.fast', { minutes: String(Math.round(Math.abs(clockBehindMs) / 60_000)) })}</p>}
      {areas.all > areas.told && <p className="max-w-prose text-label">{t(areas.isThisOne ? 'studio.connection.areas' : 'studio.connection.areas.notThis', { told: areas.told, all: areas.all })}</p>}
    </div>
  )
}

function Connect({ area, page: { address, connection }, known, wasSent }: OnPage & { wasSent: MutableRefObject<boolean> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<'idle' | 'missing' | 'sends' | ApiError | Lost>('idle')
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (state === 'sends') return
    const code = field.current!.value.trim()
    if (code === '') {
      setState('missing')
      return field.current!.focus()
    }
    setState('sends')
    wasSent.current = true
    try {
      await client('studio.connect', { params: { area }, body: { code } }, { timeoutMs: LONGEST_MS })
    } catch (error) {
      const failure = failureOf(error)
      wasSent.current = failure instanceof Lost
      setState(failure)
    }
    void known.refresh()
  }
  const describes = [`${id}-hint`, state === 'missing' && `${id}-missing`].filter(Boolean).join(' ')
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-3">
      {connection && <p className="text-label">{t('studio.connect.again')}</p>}
      <div className="flex max-w-xl flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <label htmlFor={`${id}-code`} className="mb-1 block text-label font-medium">
            {t('studio.connect.code')}
          </label>
          <input ref={field} id={`${id}-code`} name="code" type="text" maxLength={200} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder={t('studio.connect.example')} aria-invalid={state === 'missing'} aria-describedby={describes} className={`${FIELD} font-mono`} />
        </div>
        <Button type="submit" look="main" disabled={state === 'sends'}>
          {t(state === 'sends' ? 'studio.connect.busy' : 'studio.connect')}
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-label text-secondary">
        {t('studio.connect.where')}{' '}
        <a href={address} target="_blank" rel="noreferrer" className="wrap-anywhere underline underline-offset-2">
          {t('studio.connect.open', { address: visible(address) })}
        </a>
      </p>
      <div role="alert" className="empty:hidden">
        {state === 'missing' && (
          <p id={`${id}-missing`} className="text-label font-medium text-destructive">
            {t('studio.connect.missing')}
          </p>
        )}
        {state instanceof ApiError && (state.code === 'bad_request' && state.reason !== 'code_invalid' ? <Notice kind="bad">{t('studio.connect.noCode')}</Notice> : <RefusedWords error={state} />)}
        {state instanceof Lost && <Notice kind="bad">{t(isHeard(known.at, state.since) ? 'shell.notDone' : 'studio.unsure')}</Notice>}
      </div>
    </form>
  )
}

function Leave({ area, page: { connection }, known }: OnPage) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('studio.leave')}
      title={t('studio.leave.title', { organization: visible(connection!.organization) })}
      confirm={t('studio.leave.now')}
      confirmLook="danger"
      reasonLabel={t('studio.reason')}
      send={(reason) => client('studio.leave', { params: { area }, body: { reason } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data?.connection === null}
      said={() => t('studio.leave.done')}
      onDone={() => void known.refresh()}
      goesAway={() => document.getElementById('studio-connection')}
    >
      <p className="text-label">{t('studio.leave.more')}</p>
    </ReasonDialog>
  )
}
