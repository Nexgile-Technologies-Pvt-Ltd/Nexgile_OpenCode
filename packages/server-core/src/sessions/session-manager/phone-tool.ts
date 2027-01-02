/** `phone_tool` (MCH-8) for a chat: the runner's phones do it, and the chat keeps the pictures and films. */

import { realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { ToolPictures } from '@nexgile/session-tools-core'
import { getSessionScopedToolCallbacks } from '@nexgile/shared/agent'
import type { PhoneToolCall, PhoneToolHost } from '@nexgile/shared/agent/phone-tool'
import { screenFilmBlock } from '@nexgile/shared/computer-use'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import { saveBinaryResponse } from '@nexgile/shared/utils/binary-detection'
import { filesOfChat } from '../../services/model-pictures'
import { SCREEN_FILMS_FOLDER } from './computer-use'
import type { ManagedSession } from './managed-session'

const TEXT_ONLY = 'Your model cannot see pictures: this one was kept for the person, not shown to you. Judge the screen from `snapshot`.'

export async function usePhone(host: PhoneToolHost | null, managed: ManagedSession, call: PhoneToolCall): Promise<ToolPictures> {
  if (!host) return { ok: false, error: 'This workspace has no phones.' }
  const folder = getSessionStoragePath(managed.workspace.rootPath, managed.id)
  const { root, mayRead } = filesOfChat({ folders: [managed.workingDirectory, ...(managed.additionalDirectories ?? []), folder], workspaceRootPath: managed.workspace.rootPath })
  const turn = managed.stopEpoch
  const { text, isError, picture, film } = await host.run(managed.id, call, {
    goOn: () => managed.isProcessing && managed.stopRequested !== true && managed.stopEpoch === turn,
    fileOf: (path) => {
      const file = isAbsolute(path) ? path : resolve(root, path)
      try {
        // A command can make the name a link to another file between two looks at it: what is given on is judged itself
        const real = realpathSync.native(file)
        return mayRead(file) && mayRead(real) ? real : null
      } catch {
        return null
      }
    },
    filmFolder: join(folder, SCREEN_FILMS_FOLDER),
  })
  const parts = [text]
  if (film) parts.push(screenFilmBlock(film, join))
  let images: Array<{ data: string; mimeType: string }> | undefined
  if (picture) {
    const saved = saveBinaryResponse(folder, 'phone-screenshot.jpg', Buffer.from(picture.data, 'base64'), picture.mimeType)
    if (saved.type === 'file_download') parts.push(['```image-preview', JSON.stringify({ src: saved.path, title: 'Phone' }, null, 2), '```'].join('\n'))
    if (getSessionScopedToolCallbacks(managed.id)?.browserModelVision?.()?.seesImages === false) parts.push(TEXT_ONLY)
    else images = [picture]
  }
  const all = parts.join('\n\n')
  // What was seen before a step failed goes with the reason
  return isError ? { ok: false, error: all } : { ok: true, text: all, ...(images ? { images } : {}) }
}
