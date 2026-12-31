/** What opens over the page of a shared chat (SHW-4): one step, the changes of an answer, pictures, and a creation in its closed frame. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { collectFileChangesFromActivities, getFirstFileChangeIdForActivity } from '@/lib/file-changes'
import { injectCapabilityShim } from '@nexgile/shared/artifacts/capabilities'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import type { ActivityItem } from '@nexgile/ui/chat'
import { ActivityCardsOverlay, FullscreenOverlayBase, ImagePreviewOverlay, MultiDiffPreviewOverlay } from '@nexgile/ui/overlay'
import { IsolatedFrame } from '@nexgile/ui/frames'
import { extractOverlayCards } from '@nexgile/ui/tool-parsers'
import { useThemeHere } from '../web-editor/page-theme'
import { HIDDEN_WRITE } from './entries-view'

export type Shown =
  | { kind: 'step'; activity: ActivityItem; activities: ActivityItem[] }
  | { kind: 'changes'; activities: ActivityItem[]; path?: string }
  | { kind: 'pictures'; items: { src: string; label?: string }[]; first: number; read(src: string): Promise<string> }
  | { kind: 'creation'; name: string; version: number; html: string }

const oneWay = (path: string): string => path.replace(/\\/g, '/')

export default function SharedChatDetails({ shown, onClose }: { shown: Shown; onClose(): void }) {
  const { t } = useTranslation()
  const theme = useThemeHere()
  if (shown.kind === 'pictures') {
    const { items, first, read } = shown
    return <ImagePreviewOverlay isOpen onClose={onClose} filePath={items[first]?.src ?? ''} items={items} initialIndex={first} title={items[first]?.label} loadDataUrl={read} theme={theme} />
  }
  if (shown.kind === 'creation') return <Creation shown={shown} theme={theme} onClose={onClose} />
  const changes = collectFileChangesFromActivities(shown.activities)
  const focused = shown.kind === 'step'
    ? getFirstFileChangeIdForActivity(shown.activity.id, changes)
    : changes.find(({ filePath }) => shown.path !== undefined && oneWay(filePath) === oneWay(shown.path))?.id
  if (shown.kind === 'changes' || focused) return <MultiDiffPreviewOverlay isOpen onClose={onClose} changes={changes} consolidated={shown.kind === 'changes'} focusedChangeId={focused} theme={theme} />
  const { activity } = shown
  const { intent = '', toolInput } = activity
  // A change that is left out: which file it was, and that there is no more to see
  const cards = activity.toolName === HIDDEN_WRITE
    ? [{ id: 'left-out', label: t('cloud.sharedChat.reader.step'), data: { type: 'generic' as const, title: typeof toolInput?.file_path === 'string' ? toolInput.file_path : '', content: intent } }]
    : extractOverlayCards(activity)
  return <ActivityCardsOverlay isOpen onClose={onClose} cards={cards} title={(activity.toolName === HIDDEN_WRITE ? '' : activity.displayName || activity.toolName) || t('cloud.sharedChat.reader.step')} theme={theme} onOpenUrl={(url) => { if (/^https?:/i.test(url)) window.open(url, '_blank', 'noopener,noreferrer') }} />
}

/** The page of a creation as the chat shows it to its workspace: without the network, and `window.nexgile` answers it nothing. */
function Creation({ shown: { name, version, html }, theme, onClose }: { shown: Extract<Shown, { kind: 'creation' }>; theme: 'light' | 'dark'; onClose(): void }) {
  const { t } = useTranslation()
  const page = useMemo(() => withArtifactFramePolicy(injectCapabilityShim(html, [])), [html])
  return (
    <FullscreenOverlayBase isOpen onClose={onClose} title={name} subtitle={t('cloud.sharedChat.reader.creation.version', { version })} accessibleTitle={name} fill>
      <div className="relative min-h-0 w-full flex-1" data-shared-creation-page="">
        <IsolatedFrame
          title={name}
          sandbox="allow-scripts allow-forms"
          scripts
          component="SharedCreation"
          stateTheme={theme}
          referrerPolicy="no-referrer"
          html={page}
          className="absolute inset-0 block h-full w-full border-0"
          data-theme={theme}
          style={{ colorScheme: theme }}
        />
      </div>
    </FullscreenOverlayBase>
  )
}
