/**
 * The failure of an MCP server as a sentence (MCP-06, #171), with the transport's own words
 * kept behind Show details, and Authenticate for a 401 (ported from the Coding Agent's McpView).
 *
 * What the transport reports is written for whoever is debugging the server; it says nothing
 * to someone who just wants their tools back, and buries the step that resolves it. The raw
 * text is hidden, never discarded: the moment it is wanted is the moment someone is working
 * out why the sentence is wrong.
 *
 * Authenticate signs in the way the source does elsewhere in the app: an OAuth server (declared
 * or discovered) runs the browser sign-in with a loopback callback, and while it runs a code box
 * takes the code (or the whole redirect address) for a provider that shows it instead of
 * redirecting; a bearer server asks for its access token, stored in the OS credential store.
 */

import { KEY_FIELD } from '@nexgile/ui/key-field'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PLUGIN_SERVER_ERROR_KEYS, isSignInError, summariseServerError } from '@nexgile/shared/mcp-config/server-error'
import type { ServerErrorSummary } from '@nexgile/shared/mcp-config/server-error'
import type { McpServerRow } from '@nexgile/shared/mcp-config/servers'
import { useRoleAllows } from '@/host'
import { ContinueSignInLink, EgressRefusedNotice, useEgressCheck } from '@/components/sources/SourceSignIn'
import { unlessTypedOn } from '@/hooks/useTypedOn'

/**
 * The i18n key of a failure's sentence. A plugin's server has the plugin's config, so advice to
 * check "your MCP configuration" points to a file that cannot fix it: its own sentence leaves
 * that out, and a line under it names the plugin instead.
 */
export function serverErrorSentenceKey(row: Pick<McpServerRow, 'origin'>, summary: ServerErrorSummary): string {
  const key = row.origin === 'plugin' && PLUGIN_SERVER_ERROR_KEYS.has(summary.key) ? `plugin.${summary.key}` : summary.key
  return `mcpServers.serverError.${key}`
}

export interface McpServerAuthState {
  /** Authenticate is offered: a 401-shaped failure on a server that can be signed in to. */
  needsAuth: boolean
  /** The browser sign-in is running. */
  opening: boolean
  /** The access-token field is showing (bearer servers). */
  tokenStarted: boolean
  submitting: boolean
  error: string | null
  token: string
  setToken: (value: string) => void
  begin: () => void
  submitToken: () => void
  /** The pasted authorization code (OAuth servers, while the browser sign-in runs). */
  code: string
  setCode: (value: string) => void
  /** The pasted code was handed to the sign-in, which is now exchanging it. */
  codeSubmitting: boolean
  /** The pasted text was not a code, or no sign-in was waiting for it. */
  codeRejected: boolean
  submitCode: () => void
  /** The browser blocked the sign-in window (web app, WEB-16): the provider's address for "Continue sign-in". */
  signInLink: string | null
}

/** Authenticate's state for a row; `onSignedIn` starts the server again and reloads. */
export function useMcpServerAuth(row: McpServerRow, workspaceId: string, onSignedIn: () => Promise<void>): McpServerAuthState {
  const [opening, setOpening] = React.useState(false)
  const [tokenStarted, setTokenStarted] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [token, setToken] = React.useState('')
  const [code, setCodeValue] = React.useState('')
  const [codeSubmitting, setCodeSubmitting] = React.useState(false)
  const [codeRejected, setCodeRejected] = React.useState(false)
  const [signInLink, setSignInLink] = React.useState<string | null>(null)
  const setCode = (value: string) => { setCodeValue(value); setCodeRejected(false) }
  // A workspace's viewers never sign a server in (WEB-16, D11); always true on desktop
  const maySignIn = useRoleAllows('oauth:start')

  // Only a 401-shaped failure is something signing in can fix; offering it on every error
  // would send people to a browser that cannot help them.
  const needsAuth = maySignIn && row.enabled && row.status === 'disconnected' && !!row.signIn && isSignInError(row.error)

  React.useEffect(() => {
    if (needsAuth) return
    setTokenStarted(false)
    setToken('')
    setError(null)
  }, [needsAuth])

  const begin = () => {
    setError(null)
    if (row.signIn === 'token') {
      setTokenStarted(true)
      return
    }
    setOpening(true)
    setSignInLink(null)
    void (async () => {
      try {
        const result = await window.electronAPI.performOAuth({ sourceSlug: row.slug, onSignInLink: setSignInLink })
        if (!result.success) {
          setError(result.error ?? '')
          return
        }
        await onSignedIn()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setOpening(false)
        setSignInLink(null)
        setCodeValue('')
        setCodeSubmitting(false)
        setCodeRejected(false)
      }
    })()
  }

  const submitCode = () => {
    const value = code.trim()
    if (!value || codeSubmitting) return
    setCodeRejected(false)
    setCodeSubmitting(true)
    void (async () => {
      const accepted = await window.electronAPI.submitOAuthCode({ sourceSlug: row.slug, code: value }).catch(() => false)
      if (!accepted) {
        setCodeSubmitting(false)
        setCodeRejected(true)
      }
    })()
  }

  const submitToken = () => {
    const value = token.trim()
    if (!value || submitting) return
    setSubmitting(true)
    setError(null)
    void (async () => {
      try {
        await window.electronAPI.saveSourceCredentials(workspaceId, row.slug, value)
        setToken(unlessTypedOn(token, ''))
        setTokenStarted(false)
        await onSignedIn()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setSubmitting(false)
      }
    })()
  }

  return { needsAuth, opening, tokenStarted, submitting, error, token, setToken, begin, submitToken, code, setCode, codeSubmitting, codeRejected, submitCode, signInLink }
}

/** The Authenticate button beside the server's name. */
export function McpServerAuthButton({ row, auth }: { row: McpServerRow; auth: McpServerAuthState }) {
  const { t } = useTranslation()
  if (!auth.needsAuth) return null
  return (
    <Button
      variant="secondary"
      size="sm"
      className="h-6 shrink-0 gap-1 px-2"
      disabled={auth.opening || auth.submitting}
      aria-label={t('mcpServers.serverAuth.authenticateNamed', { name: row.name })}
      onClick={auth.begin}
      data-testid="mcp-server-authenticate"
    >
      <ExternalLink className="size-3" aria-hidden />
      {auth.opening ? t('mcpServers.serverAuth.opening') : t('mcpServers.serverAuth.authenticate')}
    </Button>
  )
}

/** The panel under a failed server: token field, sign-in error, sentence and Show details. */
export function McpServerErrorPanel({ row, auth }: { row: McpServerRow; auth: McpServerAuthState }) {
  const { t } = useTranslation()
  const [showDetail, setShowDetail] = React.useState(false)
  const summary = row.status === 'disconnected' ? summariseServerError(row.error) : undefined
  const fromPlugin = row.origin === 'plugin'
  const errorKey = summary && serverErrorSentenceKey(row, summary)
  const refused = useEgressCheck(summary?.key === 'blockedByPolicy' && row.host ? [row.host] : [])
  const detailId = React.useId()
  const tokenId = React.useId()
  const codeId = React.useId()

  // Nothing to show is rendered as nothing.
  if (!summary && !auth.tokenStarted && !auth.opening && !auth.error) return null

  return (
    <div className="ml-[42px] flex flex-col gap-2" data-testid="mcp-server-error-panel">
      {auth.opening && (
        <p className="text-caption text-tertiary" data-testid="mcp-server-auth-waiting">{t('mcpServers.serverAuth.waiting')}</p>
      )}
      {auth.opening && <ContinueSignInLink url={auth.signInLink} className="text-caption text-foreground" />}
      {auth.opening && (
        <div className="flex items-center gap-2">
          <label htmlFor={codeId} className="sr-only">{t('mcpServers.serverAuth.codeLabel')}</label>
          <Input
            id={codeId}
            autoComplete="off"
            spellCheck={false}
            value={auth.code}
            disabled={auth.codeSubmitting}
            onChange={(event) => auth.setCode(event.target.value)}
            enterKeyHint="done"
            onKeyDown={(event) => { if (event.key === 'Enter') auth.submitCode() }}
            placeholder={t('mcpServers.serverAuth.codePlaceholder')}
            className="h-7 flex-1 text-caption"
            data-testid="mcp-server-auth-code"
          />
          <Button
            variant="secondary"
            size="sm"
            className="h-7 shrink-0"
            disabled={auth.codeSubmitting || !auth.code.trim()}
            onClick={auth.submitCode}
          >
            {auth.codeSubmitting ? t('mcpServers.serverAuth.submitting') : t('mcpServers.serverAuth.submit')}
          </Button>
        </div>
      )}
      {auth.opening && auth.codeRejected && (
        <p className="text-caption text-destructive" role="alert" data-testid="mcp-server-auth-code-rejected">
          {t('mcpServers.serverAuth.codeRejected')}
        </p>
      )}
      {auth.tokenStarted && (
        <div className="flex items-center gap-2">
          <label htmlFor={tokenId} className="sr-only">{t('mcpServers.serverAuth.tokenLabel')}</label>
          <Input
            id={tokenId}
            type="password"
            {...KEY_FIELD}
            autoFocus
            value={auth.token}
            onChange={(event) => auth.setToken(event.target.value)}
            enterKeyHint="done"
            onKeyDown={(event) => { if (event.key === 'Enter') auth.submitToken() }}
            placeholder={t('mcpServers.serverAuth.tokenPlaceholder')}
            className="h-7 flex-1 text-caption"
            data-testid="mcp-server-auth-token"
          />
          <Button
            variant="secondary"
            size="sm"
            className="h-7 shrink-0"
            disabled={auth.submitting || !auth.token.trim()}
            onClick={auth.submitToken}
          >
            {auth.submitting ? t('mcpServers.serverAuth.submitting') : t('mcpServers.serverAuth.submit')}
          </Button>
        </div>
      )}
      {auth.error !== null && (
        <p className="break-words text-caption text-destructive" role="alert" data-testid="mcp-server-auth-error">
          {t('mcpServers.serverAuth.failed', { error: auth.error })}
        </p>
      )}
      {summary && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start gap-1.5">
            <CircleAlert className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />
            <span className="flex-1 text-caption text-destructive" data-testid="mcp-server-error" data-error-key={summary.key}>
              {t(errorKey!)}
            </span>
          </div>
          <EgressRefusedNotice refused={refused} className="flex flex-col gap-1 pl-5 text-caption text-secondary" />
          {fromPlugin && (
            <p className="pl-5 text-caption text-tertiary">
              {t('mcpServers.serverError.fromPlugin', { plugin: row.originDetail ?? row.name })}
            </p>
          )}
          <button
            type="button"
            aria-expanded={showDetail}
            aria-controls={detailId}
            onClick={() => setShowDetail(shown => !shown)}
            className="w-fit pl-5 text-left text-caption text-tertiary underline-offset-2 hover:text-foreground hover:underline"
            data-testid="mcp-server-error-toggle"
          >
            {showDetail ? t('mcpServers.serverError.hideDetails') : t('mcpServers.serverError.showDetails')}
          </button>
          {showDetail && (
            <pre
              id={detailId}
              className="ml-5 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded border border-border/60 px-2 py-1.5 font-mono text-caption text-tertiary"
              data-testid="mcp-server-error-detail"
            >
              {summary.detail}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}
