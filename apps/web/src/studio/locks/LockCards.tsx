/**
 * The locks of a project beside the list of its members (ORG-4, docs/agents/project-locks.md): the whole project, single folders and files, and
 * the locks that have ended. Everybody who sees the project reads them; whoever manages it or approves its releases locks and unlocks.
 */
import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, LockOpen } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_LOCK_LIMITS as L, type StudioLock, type StudioLocks, type StudioOpenLock } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useSession } from '../../shell/session'
import { AccessStore } from '../access/access-store'
import { MoreButton, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { nameOr } from '../release/words'
import { AskDialog, LockDialog, UnlockDialog } from './dialogs'
import { endWords, lockedBy, ownAsk, partsOf, partWords, untilWords } from './lock-words'

/** Somebody else may lock or unlock while the page is open. */
const REFRESH_MS = 8_000
/** So many of the locks that have ended are drawn at first, and with each press on "Show more". */
const STEP = 20

type Open = { do: 'lock'; what: 'project' | 'part' } | { do: 'ask' | 'unlock'; lock: StudioLock }

const Said = ({ words, className = '' }: { words: string; className?: string }) => <q dir="auto" className={`wrap-anywhere ${className}`}>{written(words)}</q>

export interface LockCardsProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  files: PackageFiles
  /** The page of the project shows what is locked. */
  onReload(): Promise<void>
}

export function LockCards({ client, params, files, onReload }: LockCardsProps) {
  const { t } = useTranslation()
  const id = useId()
  const self = useSession().session?.user.id ?? null
  const store = useMemo(() => new AccessStore<StudioLocks>(() => client.call('studio.locks.list', { params })), [client, params])
  const { value, error, reading } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState('')
  const [most, setMost] = useMoreLines(STEP)
  const parts = useMemo(() => partsOf(files.keys()), [files])
  useEffect(() => void store.read(), [store])
  usePeriodicRefresh(() => void store.read(), REFRESH_MS)

  if (!value) {
    return (
      <section className={CARD} aria-label={t('studio.locks.label')} data-locks="">
        {error === null ? <LoadingRows label={t('studio.locks.loading')} /> : <Problem error={error} reading={reading} onRetry={() => void store.read()} />}
      </section>
    )
  }
  const { mayLock, mayAsk, nobodyUnlocks, ended } = value
  const whole = value.open.find(({ path }) => path === '')
  const locked = value.open.filter(({ path }) => path !== '')
  const isFull = value.open.length >= L.open
  const onDone = (locks: StudioLocks, words: string) => {
    setOpen(null)
    setSaid(words)
    void store.act(() => Promise.resolve(locks))
    void onReload()
  }
  const dialog = { client, params, onClose: () => setOpen(null), onDone }

  const actions = (lock: StudioOpenLock, isSmall: boolean): ReactNode => {
    const asked = ownAsk(lock, self)
    const of = lock.path === '' ? undefined : partWords(t, lock)
    const look = isSmall ? 'h-8 text-label-sm' : ''
    const Main = isSmall ? SecondaryButton : PrimaryButton
    const mayAskHere = mayAsk && lock.by?.id !== self
    if (!mayLock && !mayAskHere) return null
    return (
      <div className="flex min-w-0 flex-col items-start gap-2">
        {asked && mayAskHere && <p className="text-label-sm" data-lock-asked="">{t('studio.locks.asked.self', { time: formatDateTime(asked.at) })}</p>}
        <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
          {mayAskHere && !asked && <SecondaryButton onClick={() => setOpen({ do: 'ask', lock })} aria-label={of && t('studio.locks.ask.openOf', { part: of })} className={look} data-lock-ask={lock.path}>{t('studio.locks.ask.open')}</SecondaryButton>}
          {mayLock && <Main onClick={() => setOpen({ do: 'unlock', lock })} aria-label={of && t('studio.locks.unlock.of', { part: of })} className={look} data-lock-unlock={lock.path}>{t('studio.locks.unlock.button')}</Main>}
        </div>
      </div>
    )
  }
  const asks = ({ asks: all }: StudioOpenLock): ReactNode => mayLock && all.length > 0 && (
    <ul role="list" aria-label={t('studio.locks.asked.label')} className="flex min-w-0 flex-col gap-1 text-label-sm" data-lock-asks={all.length}>
      {all.map(({ by, words, at }) => (
        <li key={by.id} className="wrap-anywhere">{t('studio.locks.asked.by', { name: nameOr(t, by), time: formatDateTime(at) })}{words && <> <Said words={words} /></>}</li>
      ))}
    </ul>
  )

  return (
    <div className="flex min-w-0 flex-col gap-4" data-locks={value.open.length} data-ready="">
      <SaidHere isResult>{said && <p className="rounded-xl border border-border bg-fill-selected px-4 py-3 text-label-sm wrap-anywhere" data-lock-said="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} reading={reading} onRetry={() => void store.read()} />}
      {(whole || mayLock) && (
        <section aria-labelledby={`${id}-whole`} className={CARD} data-lock-card={whole ? 'locked' : 'open'}>
          <h2 id={`${id}-whole`} tabIndex={-1} className={`${SECTION_TITLE} flex min-w-0 items-start gap-2`}>
            {whole ? <Lock aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-accent" /> : <LockOpen aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-accent" />}
            <span className="min-w-0">{whole ? lockedBy(t, whole) : t('studio.locks.open.title')}</span>
          </h2>
          {whole ? (
            <>
              <Said words={whole.reason} />
              <p className="text-label-sm text-secondary">{t('studio.locks.means.project')}</p>
              <p className="text-label-sm text-secondary" data-lock-since="">{t('studio.locks.since', { version: whole.version, time: formatDateTime(whole.at) })} {whole.until ? t('studio.locks.endsAt', { time: formatDateTime(whole.until) }) : t('studio.locks.noEnd')}</p>
              {nobodyUnlocks && <p className="text-label-sm" data-nobody-unlocks="">{t('studio.locks.nobody')}</p>}
              {asks(whole)}
              {actions(whole, false)}
            </>
          ) : (
            <>
              <p className="text-label-sm text-secondary">{t('studio.locks.open.text')}</p>
              <SecondaryButton onClick={() => setOpen({ do: 'lock', what: 'project' })} disabled={isFull} className="self-start" data-lock-project="">{t('studio.locks.open.button')}</SecondaryButton>
            </>
          )}
        </section>
      )}
      {(locked.length > 0 || mayLock) && (
        <section aria-labelledby={`${id}-parts`} className={CARD} data-lock-parts-card={locked.length}>
          <h2 id={`${id}-parts`} tabIndex={-1} className={SECTION_TITLE}>{t(mayLock ? 'studio.locks.part.title' : 'studio.locks.part.titleRead')}</h2>
          {locked.length > 0 ? (
            <table aria-labelledby={`${id}-parts`} className="w-full min-w-0 table-fixed text-label">
              <thead>
                <tr>
                  <th scope="col" className="w-[62%] py-2 pe-3 text-start text-label-sm font-medium text-secondary">{t('studio.locks.column.file')}</th>
                  <th scope="col" className="py-2 text-start text-label-sm font-medium text-secondary">{t('studio.locks.column.by')}</th>
                </tr>
              </thead>
              <tbody>
                {locked.map((lock) => (
                  <tr key={lock.id} className="border-t border-border" data-lock={lock.path}>
                    <th scope="row" className="min-w-0 py-2.5 pe-3 text-start align-top font-normal">
                      <span dir="ltr" className="block text-label-sm font-medium wrap-anywhere">{lock.path}</span>
                      <Said words={lock.reason} className="block text-label-sm text-secondary" />
                      {lock.until && <span className="block text-label-sm text-secondary">{t('studio.locks.endsAt', { time: formatDateTime(lock.until) })}</span>}
                      {asks(lock)}
                    </th>
                    <td className="min-w-0 py-2.5 align-top">
                      <span dir="auto" className="mb-2 block wrap-anywhere">{nameOr(t, lock.by)}</span>
                      {actions(lock, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-label-sm text-secondary" data-no-parts="">{t(parts.length === 0 ? 'studio.locks.part.noFiles' : 'studio.locks.part.none')}</p>}
          {nobodyUnlocks && !whole && <p className="text-label-sm" data-nobody-unlocks="">{t('studio.locks.nobody')}</p>}
          {mayLock && parts.length > 0 && !isFull && <SecondaryButton onClick={() => setOpen({ do: 'lock', what: 'part' })} className="self-start" data-lock-another="">{t(locked.length > 0 ? 'studio.locks.part.another' : 'studio.locks.part.first')}</SecondaryButton>}
          {mayLock && isFull && <p className="text-label-sm" data-locks-full="">{t('studio.locks.refused.limit', { max: formatNumber(L.open) })}</p>}
        </section>
      )}
      {ended.length > 0 && (
        <details className="min-w-0" data-locks-ended={ended.length}>
          <summary className={SUMMARY}>{t('studio.locks.ended.title', { count: ended.length, number: formatNumber(ended.length) })}</summary>
          <ol role="list" className="mt-2 flex min-w-0 flex-col rounded-xl border border-border bg-raised text-label-sm">
            {ended.slice(0, most).map((lock) => (
              <li key={lock.id} className="min-w-0 border-t border-border px-4 py-2.5 wrap-anywhere first:border-t-0" data-lock-ended={lock.path}>
                <p><span dir="auto" className="font-medium">{partWords(t, lock)}</span>. {lockedBy(t, lock)}: <Said words={lock.reason} /></p>
                <p className="text-secondary">{t('studio.locks.since', { version: lock.version, time: formatDateTime(lock.at) })} {endWords(t, lock)}</p>
              </li>
            ))}
          </ol>
          {ended.length > most && <MoreButton reading={false} onMore={() => setMost(most + STEP)} className="mt-2">{t('studio.locks.ended.more', { number: formatNumber(ended.length - most) })}</MoreButton>}
        </details>
      )}
      {open?.do === 'lock' && <LockDialog {...dialog} parts={open.what === 'part' ? parts : undefined} taken={new Set(value.open.map(({ path }) => path))} />}
      {open?.do === 'ask' && <AskDialog {...dialog} lock={open.lock} />}
      {open?.do === 'unlock' && <UnlockDialog {...dialog} lock={open.lock} />}
    </div>
  )
}
