/**
 * A system that wants no account is ready with one press: there is no key to give and nobody to agree, so nothing is left to ask. What it may do can be held to less
 * afterwards, on the page of the connection, or before it, in the form.
 */
import { useRef, useState } from 'react'
import { addPath } from '../../connections/address.ts'
import { freeName } from '../../connections/names.ts'
import type { ApiError } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Said } from '../../ui/Voice.tsx'

export interface ConnectNowProps {
  area: string
  app: { id: string; name: string }
  /** The connection is there, and this button may be gone: where the reader goes on. */
  onDone(connection: string): void
}

export function ConnectNow({ area, app: { id, name: system }, onDone }: ConnectNowProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const [state, setState] = useState<'idle' | 'sends' | 'waits' | Lost | ApiError>('idle')
  // another kind of connection can have this name
  const { data, refresh } = useAnswer('connections.list', { params: { area } })
  const isBusy = useRef(false)
  const connect = async (): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setState('sends')
    const connection = freeName(id, (data?.connections ?? []).map(({ name }) => name))
    try {
      const saved = await client('connections.save', {
        params: { area, connection },
        body: { kind: 'app', settings: { app: id, sign_in: 'none' }, secret: null, test: false, replaces: null, reason: t('connections.now.reason') },
      })
      if (saved.state === 'waits') return setState('waits')
      // how it stands shows the list. A system that is away now is connected all the same
      const isGood = await client('connections.test', { params: { area, connection } }).then(({ ok }) => ok, () => false)
      await refresh()
      setState('idle')
      voice.say(t(isGood ? 'connections.now.done' : 'connections.now.done.silent', { system }))
      onDone(connection)
    } catch (error) {
      setState(failureOf(error))
      // where the answer alone was lost, the list has the connection now
      void refresh()
    } finally {
      isBusy.current = false
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button look="main" disabled={state === 'sends' || state === 'waits'} aria-label={t('connections.now.of', { system })} onClick={() => void connect()}>
          {t('connections.now')}
        </Button>
        <Link to={addPath(area, { kind: 'app', app: id })} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
          {t('connections.now.form')}
        </Link>
      </div>
      <Said isResult when={state} className="text-label empty:hidden">
        {state === 'sends' ? t('connections.now.sends', { system }) : state === 'waits' ? t('connections.now.waits') : null}
      </Said>
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && <Notice kind="bad">{t('connections.now.unsure')}</Notice>}
      </div>
      {typeof state === 'object' && !(state instanceof Lost) && <ErrorNotice error={state} />}
    </div>
  )
}
