/**
 * The question before something that others work with is deleted for good: an AI connection with its key, a source with
 * its sign-in, a skill with its files, a label on many chats, a secret nobody can read again, several automations. In a cloud workspace every member uses them, and their
 * Delete stands one row below harmless menu entries.
 */
import { i18n } from '@nexgile/shared/i18n'
import { confirmDialog } from '@/components/ui/confirm-dialog'

export type DeletedKind = 'connection' | 'profile' | 'source' | 'server' | 'skill' | 'plugin' | 'label' | 'secret'

/** Asks "Delete <name>?" with what goes with it; true when the person confirms. */
export function confirmDelete(kind: DeletedKind, name: string): Promise<boolean> {
  return confirmDialog({
    title: i18n.t('dialog.confirmDelete.title', { name }),
    description: i18n.t(`dialog.confirmDelete.${kind}`),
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
