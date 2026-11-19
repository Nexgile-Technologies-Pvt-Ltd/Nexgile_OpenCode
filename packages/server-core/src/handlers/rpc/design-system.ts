/**
 * Settings → Artifacts → Design system (ART-32, #265): the design system in force for a folder,
 * every token with the file it came from; save it as the person's default; open it to edit.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import {
  DESIGN_SYSTEM_TOKENS_FILE,
  buildDesignSystemFromCodebase,
  designSystemView,
  lookUpDesignSystem,
  machineDesignSystemDir,
  projectDesignSystemDir,
  readDesignSystemFolder,
  userDesignSystemDir,
  writeDesignSystemFolder,
  type DesignSystemView,
} from '@nexgile/shared/design-system'
import { isFolderTrusted } from '@nexgile/shared/config'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.designSystem.GET,
  RPC_CHANNELS.designSystem.SAVE_AS_DEFAULT,
  RPC_CHANNELS.designSystem.EDIT,
] as const

/** A folder name the renderer sent, or undefined: only an existing absolute folder is looked up. */
function folderOf(folder: unknown): string | undefined {
  if (typeof folder !== 'string' || !folder.trim()) return undefined
  return existsSync(folder) ? folder : undefined
}

/** The view for `folder` (no folder: only the person's and the machine's defaults are read). */
export function getDesignSystemView(folder?: string): DesignSystemView {
  const userDir = userDesignSystemDir()
  // With no folder, look up in a place that has no project files: the defaults alone.
  const cwd = folder ?? join(userDir, '..', '.no-project')
  const lookup = lookUpDesignSystem({ cwd })
  return designSystemView(lookup, {
    ...(folder && { folder }),
    userDir,
    hasUserDefault: readDesignSystemFolder(userDir).kind === 'found',
    machineDir: machineDesignSystemDir(),
  })
}

export function registerDesignSystemHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.designSystem.GET, async (_ctx, folder?: unknown): Promise<DesignSystemView> => {
    return getDesignSystemView(folderOf(folder))
  })

  // The design system in force for the folder (the code's tokens included) becomes the person's default.
  server.handle(RPC_CHANNELS.designSystem.SAVE_AS_DEFAULT, async (_ctx, folder?: unknown): Promise<DesignSystemView> => {
    const dir = folderOf(folder)
    const lookup = lookUpDesignSystem({ cwd: dir ?? join(userDesignSystemDir(), '..', '.no-project') })
    const found = lookup.found
    if (!found) throw new Error('No design system was found for this folder.')
    if (found.level === 'user') return getDesignSystemView(dir)
    writeDesignSystemFolder(userDesignSystemDir(), {
      manifest: { ...found.system.manifest, source: 'person' },
      tokens: found.system.tokens,
    })
    return getDesignSystemView(dir)
  })

  // The tokens.json to open: the folder's or default's own; the code's tokens are written into the
  // folder's .nexgile/design-system/ first (the person's action, only in a trusted folder).
  server.handle(RPC_CHANNELS.designSystem.EDIT, async (_ctx, folder?: unknown): Promise<{ file: string; view: DesignSystemView }> => {
    const dir = folderOf(folder)
    const lookup = lookUpDesignSystem({ cwd: dir ?? join(userDesignSystemDir(), '..', '.no-project') })
    const found = lookup.found
    if (!found) throw new Error('No design system was found for this folder.')
    if (found.level === 'machine') throw new Error('The machine default is set by an administrator and cannot be edited here.')
    if (found.level === 'code') {
      if (!dir || !isFolderTrusted(dir)) throw new Error('Trust this folder before writing its design system.')
      const built = buildDesignSystemFromCodebase(dir)
      if (built.kind !== 'written') throw new Error('No design tokens were found in this folder.')
      return { file: join(projectDesignSystemDir(dir), DESIGN_SYSTEM_TOKENS_FILE), view: getDesignSystemView(dir) }
    }
    return { file: join(found.dir, DESIGN_SYSTEM_TOKENS_FILE), view: getDesignSystemView(dir) }
  })
}
