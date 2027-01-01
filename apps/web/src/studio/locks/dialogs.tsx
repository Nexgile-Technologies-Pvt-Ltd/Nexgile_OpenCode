/** The dialogs about locks (ORG-4): lock the project or a part of it, ask to unlock, and unlock. What was typed stays until it was sent. */
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { File, Folder } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_LOCK_LIMITS as L, type StudioLock, type StudioLocks } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { serverNow } from '../../server-clock'
import { holdsWords } from '../../shell/find-words'
import { useSession } from '../../shell/session'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { nameOf } from '../project/name'
import { LABEL } from '../release/parts'
import { isTyped, keepUnsent, unsentOf, useUnsentText } from '../unsent'
import { folderWords, lockedBy, lockProblem, ownAsk, partWords, untilFault, type Part } from './lock-words'

interface DialogProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  onClose(): void
  /** It is done. `locks` is what is locked now. */
  onDone(locks: StudioLocks, said: string): void
}

const problemOf: ProblemOf = (_, error) => lockProblem(error)

/** So many folders and files are shown at once. Whoever looks for another one writes a part of its name. */
const MOST_SHOWN = 100

function PartChoice({ parts, taken, chosen, isMissing, disabled, onChoose }: { parts: readonly Part[]; taken: ReadonlySet<string>; chosen: string; isMissing: boolean; disabled: boolean; onChoose(path: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const found = useMemo(() => (words.trim() === '' ? parts : parts.filter(({ path }) => holdsWords(words, path))), [parts, words])
  // The one that was chosen stays in sight, also when other words are looked for
  const shown = found.slice(0, MOST_SHOWN)
  const kept = parts.find(({ path }) => path === chosen)
  if (kept && !shown.includes(kept)) shown.unshift(kept)
  const more = found.length - Math.min(found.length, MOST_SHOWN)
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled} aria-describedby={isMissing ? `${id}-missing` : undefined} aria-invalid={isMissing || undefined}>
      <legend className={`${LABEL} mb-1.5`}>{t('studio.locks.new.part')}</legend>
      <TextField id={`${id}-find`} type="search" label={t('studio.locks.new.find')} dir="auto" autoComplete="off" maxLength={400} value={words} onChange={(event) => setWords(event.target.value)} data-lock-find="" />
      <p role="status" className="text-label-sm text-secondary empty:sr-only" data-lock-found={found.length}>{found.length === 0 ? t('studio.locks.new.foundNone') : more > 0 ? t('studio.locks.new.more', { shown: formatNumber(MOST_SHOWN), number: formatNumber(found.length) }) : ''}</p>
      {shown.length > 0 && (
        <div className="flex max-h-60 min-w-0 flex-col overflow-y-auto rounded-md border border-border bg-background py-1" data-lock-parts={shown.length}>
          {shown.map(({ path, files }) => {
            const isTaken = taken.has(path)
            const Icon = files === null ? File : Folder
            return (
              <label key={path} className={`flex min-h-8 min-w-0 items-start gap-2 px-3 py-1 text-label-sm has-focus-visible:ring-2 has-focus-visible:ring-accent has-focus-visible:ring-inset ${isTaken ? 'text-secondary' : 'cursor-pointer hover:bg-fill-hover has-checked:bg-fill-selected'}`}>
                <input type="radio" name={`${id}-part`} value={path} checked={chosen === path} disabled={isTaken} onChange={() => onChoose(path)} className="mt-1 shrink-0 outline-none" data-lock-part={path} />
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />
                <span className="min-w-0 wrap-anywhere"><span dir="ltr">{path}</span>{files !== null && <span className="text-secondary"> {folderWords(t, files)}</span>}{isTaken && <span> {t('studio.locks.new.taken')}</span>}</span>
              </label>
            )
          })}
        </div>
      )}
      {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive" data-lock-part-missing="">{t('studio.locks.new.partMissing')}</p>}
    </fieldset>
  )
}

/** `parts`: a part of the project is locked, and these are the folders and files to choose from. Without it the whole project is. */
export function LockDialog({ client, params, parts, taken, onClose, onDone }: DialogProps & { parts?: readonly Part[]; taken: ReadonlySet<string> }) {
  const { t } = useTranslation()
  const id = useId()
  const place = `lock.${params.projectId}.${parts ? 'part' : 'project'}`
  const [typed, setTyped] = useState(() => ({ path: '', reason: '', until: '', ...unsentOf(place, isTyped) }))
  const [isAsked, setIsAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const reason = useRef<HTMLInputElement>(null)
  const until = useRef<HTMLInputElement>(null)
  const once = useOnce()
  const press = usePress(problemOf)
  const change = (field: keyof typeof typed, value: string) => {
    const next = { ...typed, [field]: value }
    keepUnsent(place, Object.values(next).every((one) => one === '') ? null : next)
    setTyped(next)
    setError(null)
  }
  // A file that was chosen before may be gone, or locked by now
  const path = parts && parts.some((one) => one.path === typed.path) && !taken.has(typed.path) ? typed.path : ''
  const why = nameOf(typed.reason)
  const fault = untilFault(typed.until, serverNow())
  const send = async () => {
    if (busy) return
    setIsAsked(true)
    // the field that is not right gets the focus, and says why. In the list of files it is the first one there (`first-wrong.ts`)
    if (parts && path === '') return
    if (why === '') return reason.current?.focus()
    if (until.current?.validity.badInput || fault) return until.current?.focus()
    const now = press()
    const body = { path, reason: why, until: typed.until === '' ? null : new Date(typed.until).toISOString() }
    setBusy(true)
    setError(null)
    try {
      const locks = await once(body, (idempotencyKey) => client.call('studio.locks.lock', { params, body }, { idempotencyKey }))
      keepUnsent(place, null)
      onDone(locks, t('studio.locks.said.locked', { part: partWords(t, { path }) }))
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : lockProblem(error)
  return (
    <SettingsDialog
      name="studio-lock" title={t(parts ? 'studio.locks.new.titlePart' : 'studio.locks.new.title')} wide scrollBody busy={busy} onClose={onClose} onSubmit={() => void send()}
      description={<p>{t(parts ? 'studio.locks.means.part' : 'studio.locks.means.project')}</p>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-lock-send="">{t(busy ? 'studio.locks.new.busy' : 'studio.locks.new.button')}</PrimaryButton></>}
    >
      {parts && <PartChoice parts={parts} taken={taken} chosen={path} isMissing={isAsked && path === ''} disabled={busy} onChoose={(chosen) => change('path', chosen)} />}
      <TextField
        ref={reason} id={`${id}-reason`} label={t('studio.locks.new.reason')} hint={t('studio.locks.new.reasonHint')} dir="auto" autoComplete="off" maxLength={L.reason} disabled={busy} aria-required value={typed.reason}
        onChange={(event) => change('reason', event.target.value)} error={isAsked && why === '' ? t('studio.locks.new.reasonMissing') : null} data-lock-reason=""
      />
      <TextField
        ref={until} id={`${id}-until`} type="datetime-local" label={t('studio.locks.new.until')} hint={t('studio.locks.new.untilHint')} max="2099-12-31T23:59" disabled={busy} value={typed.until} className="max-w-full self-start"
        onChange={(event) => change('until', event.target.value)} error={fault === null ? null : t(fault === 'past' ? 'studio.locks.new.past' : 'studio.locks.new.far', { days: formatNumber(L.days) })} data-lock-until=""
      />
      {problem && !problem.silent && <div data-lock-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

/** Tells whoever locked it that somebody waits. Once for each person and lock. */
export function AskDialog({ client, params, lock, onClose, onDone }: DialogProps & { lock: StudioLock }) {
  const { t } = useTranslation()
  const id = useId()
  const self = useSession().session?.user.id ?? null
  const place = `lock.ask.${lock.id}`
  const [words, setWords] = useUnsentText(place)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const once = useOnce()
  const press = usePress(problemOf)
  const read = useCallback((signal: AbortSignal) => client.call('studio.locks.list', { params }, { signal }), [client, params])
  // Without an answer the person asks: a second time changes nothing
  const { value } = useRead(read)
  const before = value?.open.find((one) => one.id === lock.id)
  const asked = before && ownAsk(before, self)
  const send = async () => {
    if (busy) return
    const now = press()
    const body = { words: nameOf(words) }
    setBusy(true)
    setError(null)
    try {
      const locks = await once(body, (idempotencyKey) => client.call('studio.locks.ask', { params: { ...params, lockId: lock.id }, body }, { idempotencyKey }))
      keepUnsent(place, null)
      onDone(locks, t(locks.nobodyUnlocks ? 'studio.locks.said.nobody' : 'studio.locks.said.asked'))
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : lockProblem(error)
  return (
    <SettingsDialog
      name="studio-ask-to-unlock" title={t('studio.locks.ask.title')} busy={busy} onClose={onClose} onSubmit={() => (asked ? onClose() : void send())}
      description={<p>{lockedBy(t, lock)}: <q dir="auto" className="wrap-anywhere">{written(lock.reason)}</q></p>}
      actions={asked
        ? <PrimaryButton type="submit">{t('common.close')}</PrimaryButton>
        : <><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-ask-send="">{t(busy ? 'studio.locks.ask.busy' : 'studio.locks.ask.button')}</PrimaryButton></>}
    >
      {asked ? <p className="text-label-sm" data-asked-before="">{t('studio.locks.asked.self', { time: formatDateTime(asked.at) })}</p> : (
        <TextField
          id={`${id}-words`} label={t('studio.locks.ask.words')} hint={t(value?.nobodyUnlocks ? 'studio.locks.nobody' : 'studio.locks.ask.hint')} dir="auto" autoFocus autoComplete="off" maxLength={L.words} disabled={busy} value={words}
          onChange={(event) => setWords(event.target.value)} data-ask-words=""
        />
      )}
      {problem && !problem.silent && <div data-lock-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

export function UnlockDialog({ client, params, lock, onClose, onDone }: DialogProps & { lock: StudioLock }) {
  const { t } = useTranslation()
  const press = usePress(problemOf)
  const once = useOnce()
  const part = partWords(t, lock)
  return (
    <ConfirmDialog
      name="studio-unlock" title={lock.path === '' ? t('studio.locks.unlock.title') : t('studio.locks.unlock.titlePart', { part })} confirmLabel={t('studio.locks.unlock.button')} busyLabel={t('studio.locks.unlock.busy')}
      description={<><p>{lockedBy(t, lock)}: <q dir="auto" className="wrap-anywhere">{written(lock.reason)}</q></p><p>{t('studio.locks.unlock.text')}</p></>} describe={lockProblem} onClose={onClose}
      onConfirm={() => press().watch(once(lock.id, (idempotencyKey) => client.call('studio.locks.unlock', { params: { ...params, lockId: lock.id } }, { idempotencyKey })).then((locks) => onDone(locks, t('studio.locks.said.unlocked', { part }))))}
    />
  )
}
