/**
 * The question before something that others work with is deleted for good: an AI connection with its key, a source with
 * its sign-in, a skill with its files, a spec with its documents, a label on many chats, a secret nobody can read again, several automations. In a cloud workspace every member uses them, and their
 * Delete stands one row below harmless menu entries.
 */
import type { LlmConnection } from '@nexgile/shared/config'
import { i18n } from '@nexgile/shared/i18n'
import type { MemoryEntry } from '@nexgile/shared/memory'
import { confirmDialog } from '@/components/ui/confirm-dialog'

export type DeletedKind = 'source' | 'server' | 'skill' | 'plugin' | 'label' | 'secret' | 'spec' | 'memory'

/** Asks "Delete <name>?" with what goes with it; true when the person confirms. */
export function confirmDelete(kind: DeletedKind, name: string): Promise<boolean> {
  return confirmDialog({
    title: i18n.t('dialog.confirmDelete.title', { name }),
    description: i18n.t(`dialog.confirmDelete.${kind}`),
    confirmLabel: i18n.t('common.delete'),
    destructive: true,
  })
}

/** What a memory entry is called in the question: its first words, because most have no title. */
export function memoryEntryName({ content, title }: Pick<MemoryEntry, 'content' | 'title'>): string {
  const name = (content || title).replace(/\s+/g, ' ').trim()
  return name.length > 60 ? `${name.slice(0, 60)}…` : name
}

/** Asks before an entry of a memory is deleted. */
export function confirmDeleteMemory(entry: Pick<MemoryEntry, 'content' | 'title'>): Promise<boolean> {
  return confirmDelete('memory', memoryEntryName(entry))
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
