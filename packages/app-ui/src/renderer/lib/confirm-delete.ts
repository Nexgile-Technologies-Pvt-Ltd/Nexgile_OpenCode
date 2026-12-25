/**
 * The question before something that others work with is deleted for good: an AI connection with its key, a source with
 * its sign-in, a skill with its files, a spec with its documents, a label on many chats, a secret nobody can read again, several automations. In a cloud workspace every member uses them, and their
 * Delete stands one row below harmless menu entries.
 */
import type { LlmConnection } from '@nexgile/shared/config'
import { i18n } from '@nexgile/shared/i18n'
import { confirmDialog } from '@/components/ui/confirm-dialog'

export type DeletedKind = 'source' | 'server' | 'skill' | 'plugin' | 'label' | 'secret' | 'spec'

/** Asks "Delete <name>?" with what goes with it; true when the person confirms. */
export function confirmDelete(kind: DeletedKind, name: string): Promise<boolean> {
  return confirmDialog({
    title: i18n.t('dialog.confirmDelete.title', { name }),
    description: i18n.t(`dialog.confirmDelete.${kind}`),
    confirmLabel: i18n.t('common.delete'),
    destructive: true,
  })
}

type Connection = Pick<LlmConnection, 'slug' | 'name' | 'credentialsFrom'>

/**
 * What goes with a connection: its key, unless a profile made from it signs in with that key too. The first such
 * profile takes the key over, so it stays in the workspace and the question says with whom.
 */
export function deletedConnectionQuestion({ slug, credentialsFrom }: Connection, all: readonly Connection[]): string {
  if (credentialsFrom) return i18n.t('dialog.confirmDelete.profile')
  const heir = all.find(other => other.slug !== slug && other.credentialsFrom === slug)
  return heir
    ? i18n.t('dialog.confirmDelete.connectionKeyStays', { name: heir.name })
    : i18n.t('dialog.confirmDelete.connection')
}

/** Asks before an AI connection or a profile is deleted. */
export function confirmDeleteConnection(connection: Connection, all: readonly Connection[]): Promise<boolean> {
  return confirmDialog({
    title: i18n.t('dialog.confirmDelete.title', { name: connection.name }),
    description: deletedConnectionQuestion(connection, all),
    confirmLabel: i18n.t('common.delete'),
    destructive: true,
  })
}

/** The same for the automations picked in the list. */
export function confirmDeleteAutomations(count: number): Promise<boolean> {
  return confirmDialog({
    title: i18n.t('dialog.confirmDelete.automationsTitle', { count }),
    description: i18n.t('dialog.confirmDelete.automations'),
    confirmLabel: i18n.t('common.delete'),
    destructive: true,
  })
}
