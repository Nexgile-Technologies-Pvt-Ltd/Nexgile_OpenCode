/**
 * What is locked, above every page of a project (ORG-4): who locked it, why and until when, and the way to ask or to unlock. A part of the
 * project has one line here, and its own entry on the page of who may see the project.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioLock, StudioLocks } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { LINE } from '../layout'
import { studioProjectPath } from '../paths'
import { AskDialog, UnlockDialog } from './dialogs'
import { lockedBy, untilWords } from './lock-words'

/** So many parts are named here. */
const NAMED = 2

export interface LockBannerProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  projectId: string
  locks: readonly StudioLock[]
  /** The person may lock and unlock here, and they may ask for it. */
  mayUnlock: boolean
  mayAsk: boolean
  /** The page has all of it beside it, when there is room. */
  isBeside: boolean
  onChanged(): Promise<void>
}

export default function LockBanner({ client, orgId, orgSlug, projectId, locks, mayUnlock, mayAsk, isBeside, onChanged }: LockBannerProps) {
  const { t } = useTranslation()
  const self = useSession().session?.user.id ?? null
  const params = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const [open, setOpen] = useState<'ask' | 'unlock' | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const whole = locks.find(({ path }) => path === '')
  const parts = locks.filter(({ path }) => path !== '')
  const dialog = whole && { client, params, lock: whole, onClose: () => setOpen(null) }
  const done = (_: StudioLocks, words: string) => {
    setOpen(null)
    setSaid(words)
    void onChanged()
  }
  const sign = <Lock aria-hidden="true" className="me-2 inline-block size-4 align-text-bottom text-accent" />
  const toAll = <ShellLink href={studioProjectPath(orgSlug, projectId, 'members')} className={LINK} data-to-locks="">{t('studio.locks.toAll')}</ShellLink>
  return (
    <div className={`${LINE} bg-fill-selected ${isBeside ? 'min-[75rem]:hidden' : ''}`} data-lock-banner={whole ? 'project' : 'part'}>
      {whole ? (
        <>
          <p className="min-w-0 flex-1 basis-72 wrap-anywhere">
            {sign}<strong className="font-semibold">{lockedBy(t, whole)}</strong>{whole.until && <> {untilWords(t, whole)}</>}: <q dir="auto">{written(whole.reason)}</q> <span className="text-secondary">{said ?? t('studio.locks.means.project')}</span>
          </p>
          <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            {mayAsk && whole.by?.id !== self && said === null && <SecondaryButton onClick={() => setOpen('ask')} data-lock-ask="">{t('studio.locks.ask.open')}</SecondaryButton>}
            {mayUnlock && <SecondaryButton onClick={() => setOpen('unlock')} data-lock-unlock="">{t('studio.locks.unlock.button')}</SecondaryButton>}
            {!isBeside && toAll}
          </span>
        </>
      ) : (
        <>
          <p className="min-w-0 flex-1 basis-72 wrap-anywhere">
            {sign}<strong className="font-semibold">{t('studio.locks.parts', { count: parts.length, number: formatNumber(parts.length) })}</strong>{' '}
            <span dir="auto">{formatList([...parts.slice(0, NAMED).map(({ path }) => path), ...(parts.length > NAMED ? [t('studio.locks.moreParts', { count: parts.length - NAMED, number: formatNumber(parts.length - NAMED) })] : [])])}</span>
          </p>
          {!isBeside && toAll}
        </>
      )}
      {dialog && open === 'ask' && <AskDialog {...dialog} onDone={done} />}
      {dialog && open === 'unlock' && <UnlockDialog {...dialog} onDone={done} />}
    </div>
  )
}
