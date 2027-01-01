/**
 * `/__dev/runner` (development builds only, WEB-01): the shared app on the internal headless
 * server, before the platform exists. The page asks for the token `bun run server:dev` printed
 * (`NEXGILE_SERVER_TOKEN=…`), keeps it in this tab's session storage, and shows the workspace
 * page on the connection. A refused token shows the error screen with the token field and Retry.
 *
 * `/__dev/runner/creation` (WEB-09): a creation's own tab on the same server. A tab opened with no
 * opener starts with an empty session storage, so it asks for the token the same way.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useCallback, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Terminal } from 'lucide-react'
import CreationPage from '../cloud/agents/CreationPage'
import { devRunnerConnection, readDevRunnerToken, saveDevRunnerToken } from '../host/connectors/dev-runner'
import { PrimaryButton, TextField } from '../pages/page-parts'
import WorkspaceAppPage from '../pages/WorkspaceAppPage'
import { usePageHeadingFocus } from '../shell/page-heading'

function TokenField({ value, onChange, hint, autoFocus }: {
  value: string
  onChange: (value: string) => void
  hint?: string
  autoFocus?: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <TextField
      id={id}
      name="token"
      label={t('web.devRunner.tokenLabel')}
      hint={hint}
      type="password"
      {...KEY_FIELD}
      autoFocus={autoFocus}
      value={value}
      onChange={event => onChange(event.target.value)}
      className="min-h-11 font-mono"
    />
  )
}

function TokenForm({ onConnect }: { onConnect: (token: string) => void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const headingId = useId()
  const [token, setToken] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (token.trim()) onConnect(token)
  }
  return (
    <main id="main" className="h-full overflow-y-auto bg-background font-sans text-foreground">
      <div className="grid min-h-full place-items-center px-4 py-6 sm:py-10">
        <section aria-labelledby={headingId} className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-raised shadow-elev-2">
          <header className="grid justify-items-center gap-3 px-5 pt-6 text-center sm:gap-4 sm:px-8 sm:pt-10">
            <span aria-hidden="true" className="grid size-11 place-items-center rounded-xl border border-accent/15 bg-accent-tint">
              <img src="/favicon.svg" alt="" width="26" height="26" />
            </span>
            <h1 id={headingId} ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-balance outline-none">
              {t('web.devRunner.title')}
            </h1>
          </header>
          <form onSubmit={submit} className="grid gap-4 px-5 py-5 sm:gap-5 sm:px-8 sm:py-8">
            <TokenField value={token} onChange={setToken} hint={t('web.devRunner.tokenHint')} />
            <PrimaryButton type="submit" className="min-h-11 w-full gap-2 rounded-lg font-semibold" disabled={!token.trim()}>
              {t('web.devRunner.connect')}
              <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />
            </PrimaryButton>
          </form>
          <div className="grid gap-2 border-t border-border bg-sunken px-5 py-4 sm:px-8 sm:py-6">
            <p className="text-label-sm text-secondary">{t('web.devRunner.description')}</p>
            <div className="flex min-h-9 items-center gap-2 rounded-lg border border-border bg-background px-3">
              <Terminal aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <code className="font-mono text-label-sm">bun run server:dev</code>
            </div>
          </div>
        </section>
      </div>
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
  const retryControls = (
    <div className="w-full max-w-sm text-start">
      <TokenField value={retryToken} onChange={setRetryToken} autoFocus />
    </div>
  )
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
