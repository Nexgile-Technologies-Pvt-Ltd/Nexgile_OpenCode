/** KNW-3: the text of a private page as a requirement (docs/specs/private-area.md), which begins with its title as every one does. */
import { copyOf, HEADING } from '../../specs/product-merges/make.ts'

/** The name of a page without the ending of its file. */
export const titleOfPage = (name: string): string => name.replace(/\.(md|markdown)$/i, '').trim() || name

/** So that `# **Gift cards**` and `Gift cards` are the same words. */
const words = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * The page under `title`. A heading at its beginning that is only the name of the page gives way to it. One that says something
 * else stays, one level lower: nobody who publishes a page is told that a line of it would go.
 */
export function asRequirement(markdown: string, title: string, name: string): string {
  const heading = HEADING.exec(markdown)
  if (heading === null) return copyOf(markdown, title)
  const said = words(heading[0].slice(heading[1]!.length))
  if (said === '' || said === words(title) || said === words(titleOfPage(name))) return copyOf(markdown, title)
  return copyOf(markdown.replace(HEADING, (all, before: string) => `${before}# \n\n#${all.slice(before.length)}`), title)
}
