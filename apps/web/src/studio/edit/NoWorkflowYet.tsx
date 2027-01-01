/** What stands in the place of the picture while a project has no workflow: how to make one, or the draft of the assistant that waits for this person. */
import { useCallback, type ReactNode } from 'react'
import { Plus, Workflow } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, StudioChatSummary } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { EmptyState } from '../EmptyState'
import { studioProjectPath } from '../paths'
import { useKeptFresh } from '../tests/use-kept'

/** The newest chat with something for this person: a draft first, then an answer that is being written. */
export const chatThatWaits = (chats: readonly StudioChatSummary[]): StudioChatSummary | null => chats.find(({ draftFiles, busy }) => draftFiles > 0 && !busy) ?? chats.find(({ busy }) => busy) ?? null

interface First {
  isLocked: boolean
  /** Makes the first workflow by hand. */
  onFirst(): void
  children?: ReactNode
}

export function NoWorkflow({ waits, assistantPath, isLocked, onFirst, children }: First & { waits: StudioChatSummary | null; assistantPath(chatId: string | null): string }) {
  const { t } = useTranslation()
  const hasDraft = waits !== null && !waits.busy
  const first = <><Plus aria-hidden="true" className="size-4" />{t('studio.edit.firstWorkflow')}</>
  return (
    <EmptyState icon={Workflow} data-no-workflow="" data-assistant-waits={waits ? (hasDraft ? 'draft' : 'writing') : undefined}>
      <h2 tabIndex={-1} className="text-label-lg font-semibold outline-none">{t(!waits ? 'studio.canvas.noWorkflowTitle' : hasDraft ? 'studio.canvas.draftWaits' : 'studio.canvas.draftWritten')}</h2>
      <p className="max-w-md text-label text-secondary">{t(waits ? 'studio.canvas.draftIsNotIn' : 'studio.canvas.noWorkflow')}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {waits
          ? (
              <>
                <ShellLink href={assistantPath(waits.id)} className={PRIMARY_BUTTON_CLASS} data-to-assistant="">{hasDraft ? t('studio.assistant.toDraft', { count: waits.draftFiles }) : t('studio.canvas.toChat')}</ShellLink>
                <SecondaryButton onClick={onFirst} disabled={isLocked} className="gap-1.5" data-first-workflow="">{first}</SecondaryButton>
              </>
            )
          : (
              <>
                <PrimaryButton onClick={onFirst} disabled={isLocked} className="gap-1.5" data-first-workflow="">{first}</PrimaryButton>
                <ShellLink href={assistantPath(null)} className={SECONDARY_BUTTON_CLASS} data-to-assistant="">{t('studio.canvas.toAssistant')}</ShellLink>
              </>
            )}
      </div>
      {children}
    </EmptyState>
  )
}

export function NoWorkflowYet({ client, projectId, ...first }: First & { client: Pick<PlatformClient, 'call'>; projectId: string }) {
  const org = useCurrentOrg()
  // Only the person's own chats. Without an answer the page says what it says to everybody
  const { value } = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.assistant.get', { params: { orgId: org.orgId, projectId } }, { signal }), [client, org.orgId, projectId]))
  return <NoWorkflow {...first} waits={value ? chatThatWaits(value.chats) : null} assistantPath={(chat) => studioProjectPath(org.slug, projectId, 'assistant', { chat })} />
}
