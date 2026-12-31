/**
 * SHW-6: **Open in VS Code** in the menus of files, chats, threads and Source Control, and **Open this file in** below a file in the code editor. Both draw
 * nothing where the host has no such editor for this person (`useWebEditor`): on the desktop, for viewers, and while it is switched off.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { SquareCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StyledDropdownMenuItem } from '@/components/ui/styled-dropdown'
import { useWebEditor, type HostEditorPlace } from '@/host'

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
  if (!editor || !place) return null
  return (
    <Item onClick={() => editor.open(place)} data-testid="open-in-vscode">
      {!isShort && <SquareCode className="h-3.5 w-3.5" />}
      <span className="flex-1">{isShort ? t('workbench.vsCode.inBrowser') : t('workbench.vsCode.openIn')}</span>
    </Item>
  )
}

interface OpenThisFileInProps {
  /** Where the person is in the file when they press; null: it cannot be opened now, and what is written here says why. */
  place: () => Promise<HostEditorPlace | null>
}

export function OpenThisFileIn({ place }: OpenThisFileInProps) {
  const { t } = useTranslation()
  const editor = useWebEditor()
  const id = React.useId()
  if (!editor) return null
  return (
    <div role="group" aria-labelledby={id} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-separator px-3 py-2" data-testid="open-this-file-in">
      <span id={id} className="text-label-sm font-semibold">{t('workbench.vsCode.openThisFile')}</span>
      <Button size="sm" onClick={() => { void place().then(at => { if (at) editor.open(at) }) }}>{t('workbench.vsCode.inBrowser')}</Button>
    </div>
  )
}
