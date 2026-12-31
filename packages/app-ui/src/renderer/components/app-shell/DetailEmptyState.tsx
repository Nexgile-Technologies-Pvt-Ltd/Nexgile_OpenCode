/**
 * Detail-pane empty states: what the pane beside a list shows while nothing is selected.
 * The sessions variant carries the display heading and the New session shortcut (spec §7.8).
 */

import * as React from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useAtomValue, useStore } from 'jotai'
import { focusedPanelRouteAtom } from '@/atoms/panel-stack'
import { useNavigation } from '@/contexts/NavigationContext'
import { standsOnNoSession } from '@/contexts/navigation-history'
import { routes } from '@/lib/navigate'
import { useActionLabel } from '@/actions'
import { HotkeyKeycaps } from '@/components/ui/hotkey-keycaps'
import { useRightsAllow } from '@/host'

/** Grace period before starting a session, so route restoration (which may select one) goes first */
const NEW_SESSION_START_DELAY_MS = 300

/**
 * Desktop history view with nothing selected: the content area is always a session, so start a new
 * one (as on launch, or after the open session is deleted or archived). Renders an empty pane.
 */
export function StartNewSession() {
  const { navigate, isReady } = useNavigation()
  const store = useStore()
  const route = useAtomValue(focusedPanelRouteAtom)
  const { t } = useTranslation()
  const mayStart = useRightsAllow('sessions:create')
  React.useEffect(() => {
    if (!isReady || !mayStart) return
    const timer = setTimeout(() => {
      if (standsOnNoSession(store.get(focusedPanelRouteAtom))) void navigate(routes.action.newSession())
    }, NEW_SESSION_START_DELAY_MS)
    return () => clearTimeout(timer)
  }, [isReady, mayStart, navigate, store, route])
  return mayStart ? null : <DetailEmptyState message={t('cloud.workspace.noStartRight')} />
}

/** One quiet line, centred in the pane. */
export function DetailEmptyState({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center p-6 text-center">
      <p className="text-label text-tertiary">{message}</p>
    </div>
  )
}

/**
 * Sessions: no session selected. With sessions it invites picking one up; in a workspace without
 * any it asks the new-chat question instead. `noWorkspace` is the host's sentence for a person
 * without one.
 */
export function SessionsEmptyState({ hasSessions, noWorkspace }: { hasSessions: boolean; noWorkspace?: string }) {
  const { t } = useTranslation()
  const newChatHotkey = useActionLabel('app.newChat').hotkey

  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <h2 className="font-serif text-display text-foreground text-balance">
        {hasSessions ? t('session.emptyTitle') : t('session.emptyTitleFirst')}
      </h2>
      {noWorkspace ? <p className="max-w-prose text-copy text-secondary text-balance">{noWorkspace}</p> : newChatHotkey && (
        <p className="text-copy text-secondary">
          <Trans
            i18nKey={hasSessions ? 'session.emptyHint' : 'session.emptyHintFirst'}
            components={{ keys: <HotkeyKeycaps hotkey={newChatHotkey} className="mx-0.5 inline-flex align-[1px]" /> }}
          />
        </p>
      )}
    </div>
  )
}
