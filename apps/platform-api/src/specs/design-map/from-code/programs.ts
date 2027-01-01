/**
 * DGN-1: what the command of a container says of it, when no build file does: many systems start every service from one image with
 * `bun services/orders/src/main.ts`. The folder of that program is the part's code, pages in it make it an application, and a program of a
 * folder for tools that others reach at its address only stands in for a system of others while one develops. Pure.
 */
import { folderOf, join, nameOf } from './manifests.ts'

const PROGRAM = /(?:^|\s)((?:\.{0,2}\/)?[\w@.-]+(?:\/[\w@.-]+)*\.(?:[cm]?[jt]sx?|py|rb|php|pl|exs?|groovy))(?=\s|$)/g
/** `python -m orders.worker`, `uvicorn orders.main:app`. */
const MODULE = /(?:^|\s)(?:-m\s+)?([a-z_]\w*(?:\.[a-z_]\w*)+)(?::\w+)?(?=\s|$)/gi
/** Folders between a part and its program. */
const INNER = /^(?:src|lib|app|bin|cmd|main|server|source|dist|build)$/i

/** The file that a command starts, when the repository has it. `folder`: where the command runs. */
export function programOf(command: string, folder: string | null, paths: ReadonlySet<string>): string | null {
  const said = [...command.matchAll(PROGRAM)].map((m) => m[1]!.replace(/^\/+/, ''))
  for (const m of command.matchAll(MODULE)) said.push(`${m[1]!.replaceAll('.', '/')}.py`)
  for (const path of said) for (const at of [join(folder ?? '', path), path]) if (paths.has(at)) return at
  return null
}

/** `services/orders/src/main.ts` is of `services/orders`; '' for a program of the repository itself. */
export function folderOfProgram(program: string): string {
  let folder = folderOf(program)
  while (folder !== '' && INNER.test(nameOf(folder))) folder = folderOf(folder)
  return folder
}

const STANDS_IN = /(?:^|[/_.-])(?:mock(?:s|ed)?|fake(?:s|d)?|stub(?:s|bed)?|dummy|dummies|made-?up|stand-?ins?|simulat\w+|sandbox|emulators?)(?:[/_.-]|$)/i
/** Whether a program plays a system of others. */
export const standsIn = (program: string): boolean => STANDS_IN.test(program)

const PAGE = /\.(?:html?|xhtml|jspx?|tsx|jsx|vue|svelte|astro|ejs|hbs|pug|twig|erb|cshtml|razor)$/i
const PAGES = /(?:^|\/)(?:pages|screens)\/(?:.+\/)?[^/]+\.[cm]?[jt]sx?$/i
/** Pages that nobody opens in the part: letters, printed forms, what a tool wrote. */
const NO_PAGE = /(?:^|[/_.-])(?:e?-?mails?|letters?|newsletters?|pdf|print|reports?|coverage|swagger|openapi|docs?|fixtures?|tests?|__tests__|node_modules|vendor|stories)(?:[/_.-]|$)/i
/** Whether what lies in a folder is shown to people. */
export function hasPages(folder: string, paths: Iterable<string>): boolean {
  const start = folder === '' ? '' : `${folder}/`
  for (const p of paths) {
    if (!p.startsWith(start)) continue
    const inside = p.slice(start.length)
    if ((PAGE.test(inside) || PAGES.test(inside)) && !NO_PAGE.test(inside)) return true
  }
  return false
}

/** What a text says a folder is for: the row of a table, or the line of a list, that begins with its path. */
export function wordsOfFolders(markdown: string): Map<string, string> {
  const words = new Map<string, string>()
  for (const line of markdown.slice(0, 64 * 1024).split('\n')) {
    const m = /^\s{0,6}(?:\|\s*|[-*+]\s+)(?:\[)?`([\w@.-]+(?:\/[\w@.-]+)*)\/?`(?:\]\([^)\s]*\))?\s*(?:\||:|-|–|—)\s*(?!\s)([^|]{3,400}?)(?<!\s)\s*(?:\|.*)?$/.exec(line)
    if (m && !words.has(m[1]!)) words.set(m[1]!, m[2]!)
  }
  return words
}
