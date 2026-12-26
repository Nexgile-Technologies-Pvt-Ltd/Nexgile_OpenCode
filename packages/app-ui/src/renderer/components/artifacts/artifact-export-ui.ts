/**
 * The renderer's side of Copy and the Export menu parts (ART-36, #269).
 */

import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import {
  DropdownMenuSub as StyledDropdownMenuSub,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubContent,
  StyledDropdownMenuSubTrigger,
} from '@/components/ui/styled-dropdown'
import { writeClipboard } from '@/lib/clipboard-write'
import type { ArtifactExportMenuParts } from './ArtifactExportMenu'

/** The viewer's and the chat card's menus. */
export const STYLED_EXPORT_MENU_PARTS: ArtifactExportMenuParts = {
  Item: StyledDropdownMenuItem as ArtifactExportMenuParts['Item'],
  Separator: StyledDropdownMenuSeparator as ArtifactExportMenuParts['Separator'],
  Sub: StyledDropdownMenuSub as ArtifactExportMenuParts['Sub'],
  SubTrigger: StyledDropdownMenuSubTrigger as ArtifactExportMenuParts['SubTrigger'],
  SubContent: StyledDropdownMenuSubContent as ArtifactExportMenuParts['SubContent'],
}

/** The gallery's menus. */
export const PLAIN_EXPORT_MENU_PARTS: ArtifactExportMenuParts = {
  Item: DropdownMenuItem as ArtifactExportMenuParts['Item'],
  Separator: DropdownMenuSeparator as ArtifactExportMenuParts['Separator'],
  Sub: DropdownMenuSub as ArtifactExportMenuParts['Sub'],
  SubTrigger: DropdownMenuSubTrigger as ArtifactExportMenuParts['SubTrigger'],
  SubContent: DropdownMenuSubContent as ArtifactExportMenuParts['SubContent'],
}

/**
 * Copy (ART-36): a doc's Markdown, code's source, a visual type's PNG, after the secret check
 * on the server. Throws the refusal (naming where the secret is), or that the browser does not allow it.
 */
export async function copyArtifactToClipboard(workspaceId: string, id: string, version: number): Promise<'text' | 'png'> {
  const copied = await window.electronAPI.copyArtifact(workspaceId, id, version)
  if (copied.kind !== 'png') {
    await writeClipboard(async () => navigator.clipboard.writeText(copied.text))
    return 'text'
  }
  const bytes = Uint8Array.from(atob(copied.base64), c => c.charCodeAt(0))
  await writeClipboard(async () => navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]))
  return 'png'
}
