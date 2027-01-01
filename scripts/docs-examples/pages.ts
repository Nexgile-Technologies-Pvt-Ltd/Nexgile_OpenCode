/** The examples of the guides in docs/agents, each with the page and the line where it stands. Whoever reads a guide copies them as they are. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dir, '../..')
const GUIDES = join(ROOT, 'docs/agents')

export interface Example {
  /** Page and line, such as "starts.md:66". */
  at: string
  page: string
  text: string
}

const pagesIn = (folder: string): string[] => readdirSync(join(GUIDES, folder), { withFileTypes: true })
  .flatMap((one) => (one.isDirectory() ? pagesIn(join(folder, one.name)) : one.name.endsWith('.md') ? [join(folder, one.name)] : [])).toSorted()

/** All examples in one of these languages. A block in a list stands further in: it comes without what stands before each of its lines. */
export function examplesIn(...languages: string[]): Example[] {
  return pagesIn('').flatMap((page) => {
    const text = readFileSync(join(GUIDES, page), 'utf8').replaceAll('\r\n', '\n')
    return [...text.matchAll(new RegExp(`^( *)\`\`\`(?:${languages.join('|')})\\b[^\\n]*\\n([\\s\\S]*?)^\\1\`\`\`$`, 'gm'))].map(({ 1: indent, 2: body, index }) => ({
      at: `${page}:${text.slice(0, index).split('\n').length}`, page, text: body!.split('\n').map((line) => (line.startsWith(indent!) ? line.slice(indent!.length) : line)).join('\n'),
    }))
  })
}
