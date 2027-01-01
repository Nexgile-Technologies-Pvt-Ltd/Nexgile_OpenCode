/**
 * Pages of the built-in browser, and the files of this computer.
 *
 * In Electron a script of a page that came from a file may read every other file (the app's own pages need that
 * privilege), so a page somebody only looked at could send any of them away. And whoever steers a browser reads what its
 * page shows. So here, for every request a page makes for a `file:` address:
 *
 * - a script reads files only for a page of the chat's project, and only files of that project;
 * - a browser that an agent steers opens as a page, or in a frame, only files of that project and the files it was sent
 *   to by their address (`navigate`, before which a file outside of the chat's folder is asked about);
 * - a person's own browser follows links to files as every browser does.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are called by its request filter.
 */

import { dirname, isAbsolute, relative, sep } from 'path'
import { fileURLToPath } from 'url'
import { realPlace } from '@nexgile/shared/utils/file-place'
import type { RefusedDecision } from '@nexgile/server-core/browser/site-blocked'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export interface PageRequest {
  url: string
  resourceType?: string
  webContentsId?: number
  /** The frame that asks (Electron's `WebFrameMain`), where it is known. */
  frame?: { url?: string } | null
}

const DOCUMENTS = new Set(['mainFrame', 'subFrame', 'object'])
/** What a page shows or runs without reading it. */
const PARTS = new Set(['image', 'stylesheet', 'script', 'font', 'media'])

/** The file behind a `file:` address, its links followed. Undefined for any other address, null for one that names no file. */
export function fileOfAddress(address: string): string | null | undefined {
  if (!/^file:/i.test(address)) return undefined
  try {
    return realPlace(fileURLToPath(address))
  } catch {
    return null
  }
}

function isIn(folder: string, place: string): boolean {
  const below = relative(folder, place)
  return below === '' || (below !== '..' && !below.startsWith(`..${sep}`) && !isAbsolute(below))
}

function addressOfFrame(details: PageRequest): string | undefined {
  try {
    return details.frame?.url || undefined
  } catch {
    // The frame is gone already
    return undefined
  }
}

/** Why a page does not get this file, or null where it does (and for every address that is no file). */
export function fileRefusal(this: BrowserPaneManager, details: PageRequest, instance: BrowserInstance | undefined): RefusedDecision | null {
  const place = fileOfAddress(details.url)
  if (place === undefined) return null
  const type = details.resourceType ?? 'other'
  const refused = (message: string): RefusedDecision => ({ allowed: false, reason: 'file', host: '', message })
  if (place === null) return refused('This address names no file of this computer.')
  // The app's own pages: the empty page of a new tab, and the browser's toolbar
  const ownPage = fileOfAddress(this.browserEmptyStateUrl())
  if (ownPage && isIn(dirname(ownPage), place)) return null

  const folder = this.projectFolderFor(instance)
  const project = folder ? realPlace(folder) : null
  const inProject = (path: string | null | undefined) => !!path && !!project && isIn(project, path)
  if (!DOCUMENTS.has(type) && !PARTS.has(type)) {
    if (inProject(place) && inProject(fileOfAddress(addressOfFrame(details) ?? instance?.currentUrl ?? ''))) return null
    return refused(`A script of this page may not read ${place}: only a page of the chat's project reads files, and only those of the project.`)
  }
  if (!instance?.ownerSessionId || inProject(place)) return null
  const opened = [...instance.openedFiles]
  if (DOCUMENTS.has(type) ? opened.includes(place) : opened.some(file => isIn(dirname(file), place))) return null
  return refused(`${place} is outside of the chat's project, so a page may not open it here. It opens by its own address: the agent's navigate asks first.`)
}

/** `address` is opened because somebody asked for it: the person, or the agent after the question about files outside of its folder. */
export function noteOpenedFile(instance: BrowserInstance, address: string): void {
  const place = fileOfAddress(address)
  if (place) instance.openedFiles.add(place)
}
