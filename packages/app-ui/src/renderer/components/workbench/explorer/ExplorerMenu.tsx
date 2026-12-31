/**
 * SHW-6: the menu of a file or a folder in the tree: **Open in VS Code**. Where the host has no such editor for this person, the tree is as it was, and the
 * browser's own menu opens.
 */
import * as React from 'react'
import { ContextMenu, ContextMenuTrigger, StyledContextMenuContent, StyledContextMenuItem } from '@/components/ui/styled-context-menu'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'
import { useWebEditor, type HostEditorPlace } from '@/host'

export function ExplorerMenu({ placeOf, children }: { placeOf(path: string): HostEditorPlace | null; children: React.ReactElement }) {
  const editor = useWebEditor()
  const [place, setPlace] = React.useState<HostEditorPlace | null>(null)
  if (!editor) return children
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          const path = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path
          const at = path === undefined ? null : placeOf(path)
          setPlace(at)
          // Beside the rows there is nothing to open
          if (!at) event.preventDefault()
        }}
      >
        {children}
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <OpenInVsCodeItem place={place} item={StyledContextMenuItem} />
      </StyledContextMenuContent>
    </ContextMenu>
  )
}
