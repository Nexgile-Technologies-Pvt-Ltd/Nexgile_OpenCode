/** Shows that the one who has the link is the one who was asked: a code goes to the address of the email, and is typed here. */
import { useId, useRef, useState, type FormEvent } from 'react'
import { SendingNotice } from '../../inbox/pages/SendingNotice.tsx'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { aheadIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'

type Heard =
  | { kind: 'sent' | 'not_sent' | 'no_code' | 'empty' }
  /** `until`: when the next one can be sent, or the next try is taken. */
  | { kind: 'wait_code' | 'wait_try'; until: number }
  | { kind: 'wrong'; left: number; until: number | null }

export interface AskForCodeProps {
  params: { place: string; invitation: string }
  link: { number: number; secret: string }
  /** As much of it as helps to look into the right mailbox. */
  address: string
  /** When the page heard last what holds. */
  at: number | null
  /** Asks what holds: the page is open, or the link is over. */
  opened(): Promise<void>
}

export function AskForCode({ params, link, address, at, opened }: AskForCodeProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [asks, opens] = [useSend(opened), useSend(opened)]
  const id = useId()
  const now = useNow(1000)
  const field = useRef<HTMLInputElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** A code was asked for, here or before the page was loaded again. */
  const [hasCode, setHasCode] = useState(false)
  const [heard, setHeard] = useState<Heard | null>(null)
  const isOff = asks.state.kind === 'sends' || isBlocked(opens.state, at)

  const askForCode = (): Promise<void> => {
    setHeard(null)
    return asks.send(
      () => client('outside_page.code', { params, body: link }),
      async ({ outcome, until }) => {
        if (outcome === 'ended') return await opened()
        setHeard(outcome === 'wait' ? { kind: 'wait_code', until: Date.parse(until!) } : { kind: outcome })
        if (outcome === 'not_sent') return
        setHasCode(true)
        focusOn(() => field.current)
      },
    )
  }
  const open = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const code = field.current!.value.trim()
    setHeard(code === '' ? { kind: 'empty' } : null)
    if (code === '') return field.current!.focus()
    await opens.send(
      () => client('outside_page.open', { params, body: { ...link, code: code.slice(0, 40) } }),
      async ({ outcome, left, until }) => {
        if (outcome === 'opened' || outcome === 'ended') return await opened()
        setHeard(outcome === 'wrong' ? { kind: 'wrong', left: left!, until: until === null ? null : Date.parse(until) } : outcome === 'wait' ? { kind: 'wait_try', until: Date.parse(until!) } : { kind: 'no_code' })
        focusOn(() => {
          field.current?.select()
          return field.current
        })
      },
    )
  }
  const wait = heard && 'until' in heard && heard.until !== null && heard.until > now ? aheadIn(language, heard.until - now) : null
  const isWrong = heard?.kind === 'wrong' || heard?.kind === 'empty' || heard?.kind === 'no_code'
  return (
    <div className="space-y-4">
      <Said isAnswer when={hasCode} className="break-words">
        {t(hasCode ? 'answer.code.sent' : 'answer.code.why', { address: address.replace('…', '…\u2060') })}
      </Said>
      {hasCode && (
        <form onSubmit={(event) => void open(event)} noValidate className="space-y-3">
          <div>
            <label htmlFor={`${id}-code`} className="mb-1 block text-label font-medium">
              {t('answer.code')}
            </label>
            <input ref={field} id={`${id}-code`} name="code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={20} aria-invalid={isWrong} aria-describedby={isWrong ? `${id}-said` : undefined} className={`${FIELD} max-w-44 font-mono text-title tracking-widest`} />
          </div>
          <Button type="submit" look="main" disabled={isOff}>
            {t('answer.code.open')}
          </Button>
        </form>
      )}
      <div id={`${id}-said`} role="alert" className="empty:hidden">
        {heard?.kind === 'empty' && <Notice kind="bad">{t('answer.code.empty')}</Notice>}
        {heard?.kind === 'wrong' && <Notice kind="bad" title={t('answer.code.wrong')}>{t('answer.code.left', { count: heard.left })}{wait && ` ${t('answer.code.wait_try', { ahead: wait })}`}</Notice>}
        {heard?.kind === 'no_code' && <Notice kind="bad">{t('answer.code.no_code')}</Notice>}
        {heard?.kind === 'not_sent' && <Notice kind="bad">{t('answer.code.not_sent')}</Notice>}
        {asks.state.kind === 'error' && <ErrorWords error={asks.state.error} />}
        {asks.state.kind === 'unsure' && <Notice kind="bad">{t('answer.code.unsure')}</Notice>}
      </div>
      <SendingNotice state={opens.state} at={at} sent="other" became="nothing" />
      <Said isAnswer when={heard?.kind} className="empty:hidden">
        {(heard?.kind === 'wait_code' || heard?.kind === 'wait_try') && wait && <Notice>{t(`answer.code.${heard.kind}`, { ahead: wait })}</Notice>}
      </Said>
      {hasCode && <p className="text-label text-secondary">{t('answer.code.none')}</p>}
      <Button look={hasCode ? 'usual' : 'main'} disabled={isOff} onClick={() => void askForCode()}>
        {t(hasCode ? 'answer.code.again' : 'answer.code.send')}
      </Button>
      {!hasCode && (
        <p>
          <button type="button" className="min-h-6 text-label underline underline-offset-2 pointer-coarse:min-h-11" onClick={() => { setHasCode(true); focusOn(() => field.current) }}>
            {t('answer.code.have')}
          </button>
        </p>
      )}
    </div>
  )
}
