/** What holds for the wiki of a repository at one commit: the settings of the page, and over them what `.nexgile/wiki.yaml` says. */
import { createHash } from 'node:crypto'
import type { WikiFile } from '@nexgile/platform-client'
import type { RepoFile } from './choose.ts'
import type { Reader } from './prompts.ts'
import { matcherOf, readWikiFile, WIKI_FILE_MAX_BYTES, WIKI_FILES, WIKI_FOLDER, type FileSettings } from './settings-file.ts'
import type { WikiRow } from './store.ts'

export interface Effective {
  reader: Reader
  leftOut: readonly string[]
  pages: FileSettings['pages']
  /** Where the Markdown files go, with nothing behind it. */
  folder: string
  file: WikiFile | null
  /** Of whom, in which language and of what the pages are: with another one they are written again. */
  print: string
}

export function effectiveSettings(wiki: Pick<WikiRow, 'audience' | 'language' | 'leftOut'>, text: string | null): Effective {
  const read = text === null ? null : readWikiFile(text)
  const said = read?.settings ?? {}
  const reader = { audience: said.audience ?? wiki.audience, language: said.language ?? wiki.language }
  const leftOut = said.leftOut ?? wiki.leftOut
  const print = createHash('sha256').update(JSON.stringify([reader.audience, reader.language, leftOut, said.pages ?? null])).digest('base64url').slice(0, 32)
  return { reader, leftOut, pages: said.pages, folder: said.folder ?? WIKI_FOLDER, file: read?.file ?? null, print }
}

export async function settingsAt(read: (path: string, maxBytes: number) => Promise<{ text: string } | null>, wiki: Pick<WikiRow, 'audience' | 'language' | 'leftOut'>): Promise<Effective> {
  for (const path of WIKI_FILES) {
    const file = await read(path, WIKI_FILE_MAX_BYTES)
    if (file) return effectiveSettings(wiki, file.text)
  }
  return effectiveSettings(wiki, null)
}

/** The files that the wiki speaks of: without what is left out, and without the wiki itself. */
export function filesForWiki(files: ReadonlyMap<string, RepoFile>, { leftOut, folder }: Pick<Effective, 'leftOut' | 'folder'>): Map<string, RepoFile> {
  const isLeftOut = matcherOf(leftOut)
  return new Map([...files].filter(([path]) => !isLeftOut(path) && !path.startsWith(`${folder}/`) && !WIKI_FILES.includes(path)))
}
