import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { RenameDialog } from '@/components/ui/rename-dialog'
import { SettingsRow } from '@/components/settings'
import { peekAppHost, type HostWorkspaceMenu } from '@/host'
import { firstLetter } from '@/lib/first-letter'
import { unlessTypedOn } from '@/hooks/useTypedOn'

interface NameRowProps {
  name: string
  /** Rejects with words for the person, which show in the dialog. Null: the person may not rename the workspace. */
  onRename: ((name: string) => Promise<void>) | null
}

/**
 * Settings > Workspace's name. A cloud workspace's name is the one the platform keeps (the switcher and the Agents page
 * show it), so there the row shows and changes that one; the engine's own copy would be a second name.
 */
export function WorkspaceNameRow(engine: NameRowProps) {
  const menu = peekAppHost()?.workspaceMenu
  return menu ? <HostNameRow menu={menu} engine={engine} /> : <NameRow {...engine} />
}

function HostNameRow({ menu, engine }: { menu: HostWorkspaceMenu; engine: NameRowProps }) {
  const { items, rename } = menu.useItems()
  return <NameRow name={items.find(item => item.current)?.name ?? engine.name} onRename={rename ?? null} />
}

/** The letter in place of a workspace's picture, of the name that the row above it shows. */
export function WorkspaceLetter({ name }: { name: string }) {
  const menu = peekAppHost()?.workspaceMenu
  return menu ? <HostLetter menu={menu} name={name} /> : firstLetter(name)
}

function HostLetter({ menu, name }: { menu: HostWorkspaceMenu; name: string }) {
  const { items } = menu.useItems()
  return firstLetter(items.find(item => item.current)?.name ?? name)
}

function NameRow({ name, onRename }: NameRowProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | undefined>()

  const save = async () => {
    const next = draft?.trim()
    if (next && next !== name) {
      try {
        await onRename?.(next)
      } catch (refused) {
        setError(refused instanceof Error ? refused.message : String(refused))
        return
      }
    }
    setDraft(unlessTypedOn(draft, null))
  }

  return (
    <>
      <SettingsRow
        label={t('common.name')}
        description={name || t('settings.workspace.untitled')}
        action={onRename && (
          <Button variant="secondary" size="md" onClick={() => { setError(undefined); setDraft(name) }}>
            {t('common.edit')}
          </Button>
        )}
      />
      <RenameDialog
        open={draft !== null}
        onOpenChange={open => { if (!open) setDraft(null) }}
        title={t('settings.workspace.renameWorkspace')}
        value={draft ?? ''}
        onValueChange={value => { setError(undefined); setDraft(value) }}
        onSubmit={() => { void save() }}
        placeholder={t('settings.workspace.enterWorkspaceName')}
        error={error}
      />
    </>
  )
}
