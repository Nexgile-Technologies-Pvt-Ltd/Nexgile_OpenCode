/**
 * Said before a first chat starts, and while it does: nobody connected an AI model, so no agent can answer. Nothing is
 * held back for it, because the words and the files wait in the chat, and a chat may use a key of the person's own.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { settingsPath } from '../../settings/registry'

export interface MissingModel {
  /** An owner or administrator who can connect one; null when the person is the only one. */
  helper: string | null
  /** The organisation has none at all: the first one can be connected right here, and nothing of what others set is changed by it. */
  isFirst: boolean
}

/** What the last read said: a start is drawn by several pages in turn, and the note stays between them. */
let last: { orgId: string; missing: MissingModel | null } | null = null

/** Somebody connected one here just now. */
export function modelConnected(orgId: string): void {
  last = { orgId, missing: null }
}

/**
 * Null while a model answers, and until that is known: a failed read is no reason to say anything. Asked only for a first
 * chat, because whoever had one before knows it from there, or has a key of their own in it. `isForNobody`: the caller knows
 * that no connection is there for this person, also where one is for others.
 */
export const useMissingModel = (orgId: string, isFirstChat: boolean, isForNobody = false): MissingModel | null => useModelRead(orgId, isFirstChat, isForNobody) ?? null

/** `useMissingModel` for a page that keeps the place of the note: undefined while nobody knows yet whether one is missing. */
export function useModelRead(orgId: string, isFirstChat: boolean, isForNobody = false): MissingModel | null | undefined {
  const [read, setRead] = useState(last)
  useEffect(() => {
    if (!isFirstChat) return
    let isGone = false
    platform.call('orgs.home.get', { params: { orgId } }).then(
      ({ facts }) => {
        if (isGone) return
        last = { orgId, missing: isForNobody || facts.aiModel === 'none' ? { helper: facts.helper, isFirst: facts.aiModel === 'none' } : null }
        setRead(last)
      },
      () => {},
    )
    return () => {
      isGone = true
    }
  }, [orgId, isFirstChat, isForNobody])
  return !isFirstChat ? null : read?.orgId === orgId ? read.missing : undefined
}

/** `onConnect`: the page connects one itself, so nobody leaves it for the settings. */
export function NoModelNote({ orgSlug, helper, mayConnect, onConnect, isBusy = false, children }: Omit<MissingModel, 'isFirst'> & {
  orgSlug: string
  mayConnect: boolean
  onConnect?: ((from: HTMLButtonElement) => void) | undefined
  isBusy?: boolean
  children?: string
}) {
  const { t } = useTranslation()
  return (
    <div data-no-model="">
      <Notice tone="info">
        {t('cloud.start.noModel.title')}{' '}
        {children && <>{children} </>}
        {mayConnect && onConnect
          ? <button type="button" disabled={isBusy} onClick={event => onConnect(event.currentTarget)} className="min-h-6 rounded-sm font-medium underline underline-offset-2 pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-no-model-connect="">{t('cloud.start.noModel.connect')}</button>
          : mayConnect
          ? <ShellLink href={settingsPath(orgSlug, 'ai', '#connect')} className="font-medium underline underline-offset-2">{t('cloud.start.noModel.connect')}</ShellLink>
          : helper && <span title={nameProps(helper).title}>{t('cloud.start.noModel.ask', { name: nameProps(helper).children })}</span>}
      </Notice>
    </div>
  )
}
