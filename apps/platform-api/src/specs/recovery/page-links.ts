/**
 * WHL-3: the links between the pages of a run (docs/specs/recovery-runs.md, "Links between the pages"). Pure.
 *
 * An agent writes the title of another page in double brackets, `[[Returns]]`, and never an address: the server knows the pages of the tree
 * and makes a link of it, also to one that another branch has not written yet. What is no page stays as plain words. When the run is over,
 * a link to a page that never came is plain words too (`withoutLostLinks`), so no link leads nowhere.
 */
import { withoutCodeSpans } from '@nexgile/spec-model/placeholders'
import { titleKey } from '../work-items/extract.ts'

export interface LinkedPage {
  title: string
  /** Its address in the web app. */
  address: string
}

/** Changes what `pattern` finds in the Markdown of a text (`found`: the words as they stand there), and nothing in its code: no fence, and no span between backticks. */
function outsideCode(markdown: string, pattern: RegExp, change: (found: string) => string): string {
  let fence: string | null = null
  return markdown
    .split('\n')
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (fence !== null) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null
        return line
      }
      if (mark) {
        fence = mark
        return line
      }
      let out = ''
      let from = 0
      // (code is blanks of the same length there, so what is found stands at the same place)
      for (const found of withoutCodeSpans(line).matchAll(pattern)) {
        const end = found.index + found[0].length
        out += line.slice(from, found.index) + change(line.slice(found.index, end))
        from = end
      }
      return out + line.slice(from)
    })
    .join('\n')
}

const escapeText = (text: string): string => text.replace(/[\\[\]]/g, '\\$&')
const linkTo = (words: string, page: LinkedPage): string => `[${escapeText(words)}](${page.address})`

/** `[[Title]]` or `[[Title|other words]]`, also of a title with brackets of its own (`[[Orders [old]]]`); a reference to code (`#[[file:…]]`) is none. */
const NAMED = /(?<!#)\[\[(?:[^[\]\n]|\[[^[\]\n]{0,200}\]){1,600}\]\]/g

/** The text with a link in place of each page that it names. `find`: a page by its title or its name; null: there is none, and the words stay. */
export function withPageLinks(markdown: string, find: (named: string) => LinkedPage | null): string {
  if (!markdown.includes('[[')) return markdown
  return outsideCode(markdown, NAMED, (found) => {
    const whole = found.slice(2, -2)
    // a title may have such a line in it
    const [named, ...words] = find(whole.trim()) ? [whole] : whole.split('|')
    const page = find(named!.trim())
    const said = words.join('|').trim() || (page?.title ?? named!.trim())
    return page ? linkTo(said, page) : said
  })
}

/** Finds pages by title or name, whatever the case. */
export function pageFinder(pages: ReadonlyArray<LinkedPage & { name: string }>): (named: string) => LinkedPage | null {
  const byName = new Map(pages.map((p) => [p.name, p]))
  const byTitle = new Map(pages.map((p) => [titleKey(p.title), p]))
  return (named) => byTitle.get(titleKey(named)) ?? byName.get(named.toLowerCase()) ?? null
}

/** A bracket behind a backslash begins none: a page of many would be read again from each of them. */
const LINK = /(?<!\\)\[(?:\\.|[^\\[\]\n])*\]\([^()\s]+\)/g

/** The text without the links to pages of the project that are not there. `project`: its path in the web app; `isThere`: by the path of a page. */
export function withoutLostLinks(markdown: string, project: string, isThere: (path: string) => boolean): string {
  if (!markdown.includes(`${project}/`)) return markdown
  return outsideCode(markdown, LINK, (link) => {
    const middle = link.lastIndexOf('](')
    const path = link.slice(middle + 2, -1).split(/[?#]/, 1)[0]!.replace(/^https?:\/\/[^/]+/, '')
    if (!['features', 'design', 'product'].some((of) => path.startsWith(`${project}/${of}/`))) return link
    return isThere(path) ? link : link.slice(1, middle).replace(/\\([\\[\]])/g, '$1')
  })
}
