/** What the panel "Go on in the cloud" (CLI-5) and the question "Go on on my computer" (CLI-6) are both made of. */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { Button } from '@/components/ui/button'

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

export type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed' }

/** Asked again with `again`; what was there stays on the screen until the new answer comes. */
export function useAnswer<T>(ask: () => Promise<T>): [Loaded<T>, () => void] {
  const [answer, setAnswer] = React.useState<Loaded<T>>({ state: 'loading' })
  const [turn, setTurn] = React.useState(0)
  React.useEffect(() => {
    let isStale = false
    ask().then(value => { if (!isStale) setAnswer({ state: 'ready', value }) }, () => { if (!isStale) setAnswer({ state: 'failed' }) })
    return () => { isStale = true }
  }, [ask, turn])
  return [answer, React.useCallback(() => setTurn(current => current + 1), [])]
}

export function Note({ children, isAlert }: { children: React.ReactNode; isAlert?: boolean }) {
  return (
    <div className="flex gap-2 rounded-lg bg-info-tint p-3 text-label text-foreground" role={isAlert ? 'alert' : 'status'} data-testid="chat-to-cloud-note">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  )
}

export const Waiting = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-center gap-2 text-label text-secondary" role="status"><Spinner className="text-caption" />{children}</p>
)

export const Again = ({ onClick }: { onClick: () => void }) => {
  const { t } = useTranslation()
  return <div className="mt-2"><Button type="button" size="sm" variant="secondary" onClick={onClick}>{t('chat.toCloud.tryAgain')}</Button></div>
}

/** `again`: this computer is signed in, and what it wants to do now needs a new sign-in that asks for it too (USE-2). */
export function SignIn({ onSignedIn, again = false }: { onSignedIn: () => void; again?: boolean }) {
  const { t } = useTranslation()
  const [isBusy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState<string | null>(null)
  const signIn = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.electronAPI.signInToCloudAccount(...(again ? [{ again }] : []))
      if (result.state === 'signed_in') onSignedIn()
      else setMessage('message' in result && result.message ? result.message : t('chat.toCloud.signInEnded'))
    } catch (error) {
      setMessage(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-2">
      <Button type="button" size="sm" variant="secondary" disabled={isBusy} onClick={() => void signIn()}>{isBusy && <Spinner className="text-caption" />}{t('chat.toCloud.signIn')}</Button>
      {message && <p className="mt-1.5 text-label-sm">{message}</p>}
    </div>
  )
}
