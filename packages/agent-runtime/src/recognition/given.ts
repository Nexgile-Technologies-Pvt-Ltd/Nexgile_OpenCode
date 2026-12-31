/** A file whose pages are read, and where each of them lies in it. */
import { type Paper, paperOf } from '../documents/whole/papers.ts'
import type { GivenBytes } from '../own-process/index.ts'
import type { PageOrder } from './child.ts'
import type { PageForm } from './draw.ts'

/** A file with pages to read. */
export type GivenPages = { id: string; bytes: GivenBytes } & ({ form: PageForm } | { /** Those in an archive or on an email. The numbers of the pages are those of all papers together. */ papers: readonly Paper[] })

/** Where a page lies in the file, or in the paper in it. */
export function whereIn(file: GivenPages, page: number): Pick<PageOrder, 'form' | 'page' | 'inside'> {
  if ('form' in file) return { form: file.form, page }
  const found = paperOf(file.papers, page)
  if (!found) throw new Error(`No paper of this file has a page ${page}.`)
  return { form: found.paper.form, page: found.page, inside: found.paper.inside }
}
