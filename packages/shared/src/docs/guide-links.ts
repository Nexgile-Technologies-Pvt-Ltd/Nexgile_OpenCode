/**
 * An answer of an agent that names one of the app's guides. The agent reads them as files (`docs/specs-editing.md`), so it
 * writes `[Editing specs](./specs-editing.md#suggestions)` or just `specs-editing.md`: the first opens nothing for a person, and
 * the second says nothing to them. Both become a link to the page behind Help, with the title that it has there.
 */
import { getNexgileDocsUrl } from '../nexgile-services.ts'
import { DOCS, getDocPageUrl } from './doc-links.ts'

/** The guides for people, by the name of their file: the pages of Specs and of Cloud. */
const TITLES: ReadonlyMap<string, string> = new Map(
  Object.entries(DOCS).filter(([feature]) => /^(specs|cloud)-/.test(feature)).map(([feature, { title }]) => [feature, title]),
)
// the longest first, so that no name ends inside another one
const NAME = [...TITLES.keys()].toSorted((a, b) => b.length - a.length).join('|')
const FILE = `(${NAME})\\.md(#[\\w-]{1,200})?`
/** A piece of code, a link to the file of a guide (as it lies on the agent's machine, as the guides name their folder, or beside the guide that names it), or its name alone. */
const GUIDE = new RegExp(`(\`+)([^\`\\n]+)\\1(?!\`)|\\[([^\\]\\n]{0,300})\\]\\(<?(?:file://)?(?:/data/config/docs/|~/[\\w.-]{1,60}/docs/|\\./)?${FILE}>?\\)|(?<![\\w./:-])${FILE}(?![\\w/-]|\\.\\w)`, 'g')
const ONE_FILE = new RegExp(`^${FILE}$`)
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/

export function guidesAsLinks(text: string): string {
  if (!text.includes('.md')) return text
  let fence: string | null = null
  return text.split('\n').map((line) => {
    const mark = FENCE.exec(line)?.[1]
    if (fence !== null) {
      if (mark?.startsWith(fence)) fence = null
      return line
    }
    if (mark) {
      fence = mark
      return line
    }
    return line.replace(GUIDE, (whole, _ticks: string | undefined, code: string | undefined, words: string | undefined, linked: string | undefined, at: string | undefined, named: string | undefined, part: string | undefined) => {
      const [, page, anchor] = code === undefined ? ['', linked ?? named, at ?? part] : (ONE_FILE.exec(code.trim()) ?? [])
      if (!page) return whole
      const said = words?.replaceAll('`', '').trim() ?? ''
      return `[${said === '' || said.includes('.md') ? TITLES.get(page)! : said}](${getDocPageUrl(page)}${anchor ?? ''})`
    })
  }).join('\n')
}

/** Whether an address is a page behind Help. */
export const isGuideAddress = (href: string): boolean => href.startsWith(`${getNexgileDocsUrl()}/`)
