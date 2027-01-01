/**
 * SHW-6: **Open in VS Code** in the menus of files, chats, threads and Source Control, and **Open this file in** below a file in the code editor; beside each
 * the same on the person's own computer (CLI-4). They draw nothing where the host has no such editor for this person (`useWebEditor`, `useComputerEditor`): on
 * the desktop, for viewers, and while it is switched off.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop, SquareCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StyledDropdownMenuItem } from '@/components/ui/styled-dropdown'
import { useComputerEditor, useWebEditor, type HostEditorPlace } from '@/host'

interface OpenInVsCodeItemProps {
  /** Null: there is nothing to open yet, such as a thread without a folder. */
  place: HostEditorPlace | null | undefined
  /** The item of the menu that it stands in (a context menu has its own). */
  item?: React.ElementType
  /** In a menu that says **Open in** itself, and has no pictures. */
  isShort?: boolean
}

export function OpenInVsCodeItem({ place, item: Item = StyledDropdownMenuItem, isShort = false }: OpenInVsCodeItemProps) {
  const { t } = useTranslation()
  const editor = useWebEditor()
  const ownEditor = useComputerEditor()
  if (!place) return null
  return (
    <>
      {editor && (
        <Item onClick={() => editor.open(place)} data-testid="open-in-vscode">
          {!isShort && <SquareCode className="h-3.5 w-3.5" />}
          <span className="flex-1">{isShort ? t('workbench.vsCode.inBrowser') : t('workbench.vsCode.openIn')}</span>
        </Item>
      )}
      {ownEditor && (
        <Item onClick={() => ownEditor.open(place)} data-testid="open-on-computer">
          {!isShort && <Laptop className="h-3.5 w-3.5" />}
          <span className="flex-1">{isShort ? t('workbench.vsCode.onComputer') : t('workbench.vsCode.openOnComputer')}</span>
        </Item>
      )}
    </>
  )
}

interface OpenThisFileInProps {
  /** Where the person is in the file when they press; null: it cannot be opened now, and what is written here says why. */
  place: () => Promise<HostEditorPlace | null>
}

export function OpenThisFileIn({ place }: OpenThisFileInProps) {
  const { t } = useTranslation()
  const editor = useWebEditor()
  const ownEditor = useComputerEditor()
  const id = React.useId()
  if (!editor && !ownEditor) return null
  const openIn = (one: { open(at: HostEditorPlace): void }) => { void place().then(at => { if (at) one.open(at) }) }
  return (
    <div role="group" aria-labelledby={id} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-separator px-3 py-2" data-testid="open-this-file-in">
      <span id={id} className="text-label-sm font-semibold">{t('workbench.vsCode.openThisFile')}</span>
      {editor && <Button size="sm" onClick={() => openIn(editor)}>{t('workbench.vsCode.inBrowser')}</Button>}
      {ownEditor && <Button size="sm" variant={editor ? 'secondary' : 'primary'} onClick={() => openIn(ownEditor)}>{t('workbench.vsCode.onComputer')}</Button>}
    </div>
  )
}
