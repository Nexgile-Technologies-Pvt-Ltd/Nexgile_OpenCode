/**
 * The files of which somebody can see the pages: a photo, a scan, a PDF, alone, in an archive, or on an email or another PDF (FIL-3). In the file that was handed
 * in, all their pages have numbers of their own, one paper after the other, so what was read on a page and what a person says about it has one place.
 */
export interface Paper {
  /** Its way in the archive, the email or the PDF. Empty: it is the file itself. */
  name: string
  /** How it is opened. Null: it is the file itself. */
  inside: InsideOf | null
  form: 'pdf' | 'picture'
  /** The number of its first page among all of them. */
  first: number
  count: number
  /** Its pages that are pictures, in its own numbers. */
  scans: readonly number[]
}

/** `type`: what the file is in which it lies. `at`: its place there. */
export interface InsideOf {
  type: string
  at: readonly number[]
}

/** On which paper a page is, and its number there. Null: on none of them. */
export function paperOf(papers: readonly Paper[], number: number): { paper: Paper; page: number } | null {
  const paper = papers.find(({ first, count }) => number >= first && number < first + count)
  return paper ? { paper, page: number - paper.first + 1 } : null
}

/** For a person and for an agent: `photos/1.jpg`, `letter.pdf, page 2`, and `page 2` when it is the file itself. */
export const nameOfPage = ({ name, count, form }: Pick<Paper, 'name' | 'count' | 'form'>, page: number): string =>
  name === '' ? `page ${page}` : form === 'picture' && count === 1 ? name : `${name}, page ${page}`
