/**
 * For a viewer, where they meet something that only an editor starts: who can give them that role, and a way to ask
 * (docs/cloud/organisations-and-roles.md#asking-for-the-role-editor). `title` says what they cannot do here. When an
 * administrator said yes, the session is read again and the page is the one of an editor. On the Home it can be put away in
 * this browser until something about it changes.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { LoaderCircle, PencilLine } from 'lucide-react'
import { ROLE_REQUEST_NOTE_MAX, type RoleAskResponse } from '@nexgile/platform-client'
import { formatDate, formatList } from '../format'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { codeOf, isHandledBySession } from '../shell/errors'
import { platform } from '../shell/platform'
import { sessionStore } from '../shell/session'
import { useAnswerOrder } from '../specs/hooks/answer-order'
import { unexpected, type FirstRunProblem } from './first-run/first-run'
import { NoteField } from './NoteField'
import { Notice, PrimaryButton, SecondaryButton } from './page-parts'
import { putAway, readPutAway } from './put-away'

const LOOK_MS = 60_000
const CARD = 'editor'

/** What the card says now: put away, it comes back when this changes. */
export function askStep({ ask }: RoleAskResponse): string {
  if (ask.state === 'waiting' || ask.state === 'declined') return `${ask.state}:${ask.at}`
  return ask.state === 'group' ? `group:${ask.group}` : ask.state
}

/** How it stands, in one or two sentences; `null`: the server has not said, or could not. */
export function askSentence(found: RoleAskResponse | null, t: TFunction): string {
  const ask = found?.ask
  if (ask?.state === 'group') return t('web.roles.ask.group', { group: ask.group })
  if (ask?.state === 'declined') return t('web.roles.ask.declined', { date: formatDate(ask.at), from: formatDate(ask.from) })
  const names = formatList(found?.administrators ?? [], { type: 'disjunction' })
  if (ask?.state === 'waiting') return names ? t('web.roles.ask.waiting', { date: formatDate(ask.at), names }) : t('web.roles.ask.waitingUnnamed', { date: formatDate(ask.at) })
  return names ? t('web.roles.ask.line', { names }) : t('web.roles.ask.lineUnnamed')
}

export function AskForEditor({ orgId, title, mayHide = false }: { orgId: string; title: string; mayHide?: boolean }) {
  const { t } = useTranslation()
  const [found, setFound] = useState<RoleAskResponse | null>(null)
  const [hidden, setHidden] = useState(() => (mayHide ? readPutAway(CARD, orgId) : null))
  const [writes, setWrites] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FirstRunProblem | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const order = useAnswerOrder()
  const look = useCallback(async () => {
    const counts = order.ask()
    try {
      const next = await platform.call('orgs.roleRequest.get', { params: { orgId } })
      if (!counts()) return
      setFound(next)
      // an editor by now: the session knows the old role
      if (next.ask.state === 'none') void sessionStore.refresh()
    } catch {
      // the page is whole without it, and it is asked again
    }
  }, [order, orgId])
  useEffect(() => void look(), [look])
  usePeriodicRefresh(() => void look(), LOOK_MS)

  const step = found && askStep(found)
  if (step === 'none' || (mayHide && (step === null || hidden === step))) return null
  const isOpen = found?.ask.state === 'open'

  /** The field goes away with its focus, so the card itself takes it. */
  function close() {
    setWrites(false)
    heading.current?.focus()
  }
  async function send() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const made = await platform.call('orgs.roleRequest.make', { params: { orgId }, body: note.trim() ? { note: note.trim() } : {} })
      order.changed()
      setFound(made)
      close()
    } catch (error) {
      // something changed since the page asked: what the card says now is the answer
      if (codeOf(error) === 'conflict') await look()
      else if (!isHandledBySession(error)) setProblem(unexpected(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="ask-for-editor" className="flex w-full flex-col gap-4 rounded-xl border border-border bg-raised p-4 text-start shadow-lift-1 sm:p-5" data-ask-for-editor={found?.ask.state ?? 'unknown'}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><PencilLine className="size-5" /></span>
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <h2 ref={heading} tabIndex={-1} id="ask-for-editor" className="text-label-lg font-semibold outline-none">{title}</h2>
          <p role="status" className="text-label text-secondary [overflow-wrap:anywhere]">{askSentence(found, t)}</p>
        </div>
        {!writes && (isOpen || mayHide) && (
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
            {isOpen && <SecondaryButton className="min-h-10" onClick={() => setWrites(true)} data-ask-press="">{t('web.roles.ask.press')}</SecondaryButton>}
            {mayHide && step && <SecondaryButton className="min-h-10" onClick={() => { putAway(CARD, orgId, step); setHidden(step) }} data-ask-hide="">{t('web.company.hide')}</SecondaryButton>}
          </div>
        )}
      </div>
      {writes && isOpen && (
        <form className="flex flex-col gap-3 sm:ps-14" onSubmit={event => { event.preventDefault(); void send() }}>
          <NoteField id="ask-for-editor-note" label={t('web.firstRun.ask.note')} example={t('web.roles.ask.noteExample')} maxLength={ROLE_REQUEST_NOTE_MAX} value={note} onChange={setNote} readOnly={busy} takesFocus />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} className="min-h-10 gap-2" data-ask-send="">
              {busy && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {t('web.company.ask.send')}
            </PrimaryButton>
            <SecondaryButton className="min-h-10" disabled={busy} onClick={close}>{t('web.company.ask.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </section>
  )
}
