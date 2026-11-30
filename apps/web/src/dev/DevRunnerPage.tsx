/**
 * `/__dev/runner` (development builds only, WEB-01): the shared app on the internal headless
 * server, before the platform exists. The page asks for the token `bun run server:dev` printed
 * (`NEXGILE_SERVER_TOKEN=…`), keeps it in this tab's session storage, and shows the workspace
 * page on the connection. A refused token shows the error screen with the token field and Retry.
 *
 * `/__dev/runner/creation` (WEB-09): a creation's own tab on the same server. A tab opened with no
 * opener starts with an empty session storage, so it asks for the token the same way.
 */
import { useCallback, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import CreationPage from '../cloud/agents/CreationPage'
import WorkspaceAppPage from '../pages/WorkspaceAppPage'
import { devRunnerConnection, readDevRunnerToken, saveDevRunnerToken } from '../host/connectors/dev-runner'
import { usePageHeadingFocus } from '../shell/page-heading'

function TokenField({ value, onChange, autoFocus }: { value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex w-full max-w-sm flex-col gap-1.5 text-left">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">
        {t('web.devRunner.tokenLabel')}
      </label>
      <input
        id={id}
        name="token"
        type="password"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={value}
        onChange={event => onChange(event.target.value)}
        className="h-9 rounded-md border border-border bg-background px-3 font-mono text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
    </div>
  )
}

function TokenForm({ onConnect }: { onConnect: (token: string) => void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [token, setToken] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (token.trim()) onConnect(token)
  }
  return (
    <main className="flex h-full flex-col items-center justify-center gap-4 px-4 font-sans text-foreground">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col items-center gap-4">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.devRunner.title')}</h1>
          <p className="text-label-sm text-foreground/70">{t('web.devRunner.description')}</p>
        </div>
        <TokenField value={token} onChange={setToken} />
        <button
          type="submit"
          disabled={!token.trim()}
          className="rounded-md bg-accent-solid px-4 py-1.5 text-label font-medium text-on-accent disabled:opacity-50"
        >
          {t('web.devRunner.connect')}
        </button>
      </form>
    </main>
  )
}

function DevRunner({ view }: { view: 'app' | 'creation' }) {
  const [token, setToken] = useState<string | null>(() => readDevRunnerToken())
  const [retryToken, setRetryToken] = useState('')
  const retryTokenRef = useRef('')
  retryTokenRef.current = retryToken

  const connect = useCallback((value: string) => {
    saveDevRunnerToken(value)
    setToken(value.trim())
  }, [])

  // On Retry, a token typed on the error screen replaces the one that failed
  const connection = useCallback(() => {
    const typed = retryTokenRef.current.trim()
    const current = typed || readDevRunnerToken() || ''
    if (typed) saveDevRunnerToken(typed)
    return devRunnerConnection(current)
  }, [])

  if (!token) return <TokenForm onConnect={connect} />
  const retryControls = <TokenField value={retryToken} onChange={setRetryToken} autoFocus />
  if (view === 'creation') return <CreationPage connection={connection} retryControls={retryControls} />
  return <WorkspaceAppPage connection={connection} retryControls={retryControls} />
}

export default function DevRunnerPage() {
  return <DevRunner view="app" />
}

/** `/__dev/runner/creation`: a creation's tab on the development server (WEB-09). */
export function DevCreationPage() {
  return <DevRunner view="creation" />
}
