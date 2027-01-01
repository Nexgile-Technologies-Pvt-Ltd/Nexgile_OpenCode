/**
 * The pages of a wiki as Markdown files for the repository itself (docs/cloud/repository-wiki.md): one file for each page and a
 * `README.md` that lists them, with the lines behind each sentence as links to the Git host and pictures as Mermaid.
 *
 * Pure: no host and no database.
 */
import type { WikiBlock, WikiPage, WikiSpan } from '@nexgile/platform-client'
import { nameOfRange } from './lines.ts'
import { isShownWithNext } from './text.ts'

const escaped = (text: string): string => text.replace(/[\\`*_[\]<>|~]/g, '\\$&').replace(/&(?=#?\w+;)/g, '&amp;')
/** A paragraph that begins like a heading or a list stays one. */
const asParagraph = (text: string): string => text.replace(/^(\s*)([#+=-]|\d+[.)])(?=[\s=-]|$)/, (_, space: string, sign: string) => `${space}${sign.length > 1 ? `${sign.slice(0, -1)}\\${sign.slice(-1)}` : `\\${sign}`}`)

function spanText({ text, style }: WikiSpan): string {
  if (style === 'code') {
    const ticks = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length)) + 1)
    const space = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
    return `${ticks}${space}${text}${space}${ticks}`
  }
  if (!style || text.trim() === '') return escaped(text)
  const [, before, words, behind] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!
  const sign = style === 'strong' ? '**' : '*'
  return `${before}${sign}${escaped(words!)}${sign}${behind}`
}
const spansText = (spans: readonly WikiSpan[]): string => spans.map(spanText).join('')

type Lines = WikiPage['sections'][number]['lines']

function linkOf({ path, from, to, url }: Lines[number]): string {
  const short = `${path.slice(path.lastIndexOf('/') + 1)}:${from}${to > from ? `–${to}` : ''}`
  return url === null ? spanText({ text: nameOfRange({ path, from, to }), style: 'code' }) : `[${escaped(short)}](<${url.replace(/[<>\s]/g, encodeURIComponent)}>)`
}
const links = (places: readonly number[], lines: Lines): string => (places.length === 0 ? '' : ` (${places.map((n) => linkOf(lines[n]!)).join(', ')})`)

const inMermaid = (text: string): string => `"${text.replace(/#/g, '#35;').replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/`/g, '#96;').replace(/\s+/g, ' ')}"`

function pictureText({ boxes, arrows }: Extract<WikiBlock, { type: 'picture' }>, lines: Lines): string {
  const isChain = arrows.every((arrow, i) => arrow.from === i && arrow.to === i + 1)
  const shown = [...new Set([...boxes.flatMap((box) => box.lines), ...arrows.flatMap((arrow) => arrow.lines)])]
  return [
    '```mermaid',
    `flowchart ${isChain ? 'LR' : 'TD'}`,
    ...boxes.map((box, i) => `  b${i}[${inMermaid(box.name)}]`),
    ...arrows.map((arrow) => `  b${arrow.from} -->${arrow.label ? `|${inMermaid(arrow.label)}|` : ''} b${arrow.to}`),
    '```',
    ...(shown.length > 0 ? ['', shown.map((n) => linkOf(lines[n]!)).join(', ')] : []),
  ].join('\n')
}

function blockText(block: WikiBlock, lines: Lines): string {
  switch (block.type) {
    case 'heading':
      return `### ${escaped(block.text)}`
    case 'text':
      return asParagraph(block.claims.map((claim, n) => `${spansText(claim.spans)}${isShownWithNext(block.claims, n) ? '' : links(claim.lines, lines)}`).join(' '))
    case 'list':
      return block.items.map((item, i) => `${block.isOrdered ? `${i + 1}.` : '-'} ${asParagraph(spansText(item.spans).trim())}${links(item.lines, lines)}`).join('\n')
    case 'table': {
      const width = Math.max(1, block.head?.length ?? 0, ...block.rows.map((row) => row.cells.length))
      const row = (cells: readonly string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`
      return [
        row((block.head ?? []).map(spansText)),
        `|${' --- |'.repeat(width)}`,
        ...block.rows.map(({ cells, lines: shown }) => row(cells.map((cell, i) => `${spansText(cell)}${i === cells.length - 1 ? links(shown, lines) : ''}`))),
      ].join('\n')
    }
    case 'code': {
      const fence = '`'.repeat(Math.max(2, ...[...block.text.matchAll(/`+/g)].map((run) => run[0].length)) + 1)
      return `${fence}${block.language}\n${block.text}\n${fence}${block.lines.length > 0 ? `\n\n${block.lines.map((n) => linkOf(lines[n]!)).join(', ')}` : ''}`
    }
    case 'picture':
      return pictureText(block, lines)
  }
}

export function pageMarkdown(page: Pick<WikiPage, 'title' | 'sections'>): string {
  const sections = page.sections.map(({ heading, blocks, lines }) => [...(heading === '' ? [] : [`## ${escaped(heading)}`]), ...blocks.map((block) => blockText(block, lines))].join('\n\n'))
  return `${[`# ${escaped(page.title)}`, ...sections].filter((text) => text !== '').join('\n\n')}\n`
}

/** `README.md` lists the pages, and some file systems do not tell it from `readme.md`. */
export const fileNameOf = (slug: string): string => `${slug === 'readme' ? 'readme-page' : slug}.md`

/**
 * The text of such a file without the commit that its links and its first page name. Every push gives the pages another commit, and
 * a link to the older one shows the same lines: a file that differs in nothing else is not written again.
 */
export const withoutCommit = (text: string): string => text.replace(/\b(?:[0-9a-f]{40}|[0-9a-f]{64})\b/g, '').replace(/(?<=at commit `)[0-9a-f]{7,64}(?=`)/g, '')

export interface PageToWrite {
  page: WikiPage
  parent: string | null
}

/** The files of the wiki, with their paths in the repository. */
export function wikiFiles(pages: readonly PageToWrite[], opts: { repository: string; folder: string; commit: string }): Array<{ path: string; content: string }> {
  const depths = new Map<string, number>()
  const list = pages.map(({ page, parent }) => {
    const depth = parent === null ? 0 : (depths.get(parent) ?? -1) + 1
    depths.set(page.slug, depth)
    return `${'  '.repeat(depth)}- [${escaped(page.title)}](<${encodeURIComponent(fileNameOf(page.slug))}>)`
  })
  const index = [
    `# ${escaped(opts.repository)}`,
    ...(list.length > 0 ? [list.join('\n')] : []),
    `Nexgile writes these pages from the code, here at commit ${spanText({ text: opts.commit.slice(0, 10), style: 'code' })}. Change them in Nexgile: the next pull request writes the files anew.`,
  ].join('\n\n')
  return [{ path: `${opts.folder}/README.md`, content: `${index}\n` }, ...pages.map(({ page }) => ({ path: `${opts.folder}/${fileNameOf(page.slug)}`, content: pageMarkdown(page) }))]
}
