/**
 * JSY-4 (#1093): the texts of Azure DevOps, which are HTML or, since 2025, Markdown when a person turned a field to it
 * (https://devblogs.microsoft.com/devops/markdown-support-arrives-for-work-items/); a work item says which of its fields are
 * Markdown. Both become our Markdown, and ours becomes the form that the field has there: a field that was turned to
 * Markdown cannot go back, so nothing here turns one.
 *
 * - A mention becomes the person's name. In Markdown it holds only an id, which says nothing here: `@somebody`.
 * - A picture is its name: the files of a work item are read by themselves (JSY-3).
 */
import { convertHtml } from '@nexgile/file-readers/html'
import { readMarkdown, type Block, type Inline } from '../markdown.ts'

export type TextFormat = 'html' | 'markdown'

// A text can have a million characters and come from anybody who may write a ticket, so a tag ends where the next one begins, and a link at the next link
const LINK = /<a\b([^<>]*)>((?:(?!<a\b)[^])*?)<\/a>/gi
const PICTURE = /<img\b[^<>]*>/gi
/** An empty line of their editor. */
const EMPTY_LINE = /<(div|p)\b[^<>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/\1>/gi
const nameIn = (tag: string): string => /\balt="([^"]*)"/i.exec(tag)?.[1]?.trim() ?? ''

/** The HTML with the words alone of each link to a person: one whose attributes `isPerson` knows. */
export const withoutPeopleLinks = (html: string, isPerson: RegExp, name = (words: string): string => words): string =>
  html.replace(LINK, (link, attributes: string, words: string) => (isPerson.test(attributes) ? name(words) : link))
const MENTION = /\bdata-vss-mention="version:2\.0/i

export function htmlToMarkdown(html: string): string {
  if (html.trim() === '') return ''
  return convertHtml(withoutPeopleLinks(html.replace(EMPTY_LINE, ''), MENTION, (words) => words.replace(/^\s*@?/, '')).replace(PICTURE, (tag) => (nameIn(tag) ? `<span>${nameIn(tag)}</span>` : '')), { isQuick: true }).markdown
}

/** Azure DevOps' Markdown is GitHub's, with sizes of pictures and ids of people in it. */
export const markdownHere = (markdown: string): string =>
  markdown
    .replaceAll('\r\n', '\n')
    .replace(/@<[0-9a-f-]{36}>/gi, '@somebody')
    .replace(/!\[((?:(?!!\[)[^\]\n])*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, (_all, name: string) => name)
    .trim()

export const textHere = (value: unknown, format: TextFormat): string => (typeof value !== 'string' ? '' : (format === 'markdown' ? markdownHere : htmlToMarkdown)(value.toWellFormed().replaceAll('\0', '')))

// ── ours as HTML ─────────────────────────────────────────────────────────────

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const inline = (words: readonly Inline[]): string =>
  words
    .map((w) => {
      if (w === null) return '<br>'
      let out = escaped(w.text)
      if (w.code) out = `<code>${out}</code>`
      if (w.strike) out = `<s>${out}</s>`
      if (w.italic) out = `<em>${out}</em>`
      if (w.bold) out = `<strong>${out}</strong>`
      return w.href ? `<a href="${escaped(w.href)}">${out}</a>` : out
    })
    .join('')

function html(block: Block): string {
  switch (block.is) {
    case 'paragraph':
      return `<p>${inline(block.words)}</p>`
    case 'heading':
      return `<h${block.level}>${inline(block.words)}</h${block.level}>`
    case 'quote':
      return `<blockquote>${block.blocks.map(html).join('')}</blockquote>`
    case 'list': {
      const items = block.items.map(([first, ...rest]) => `<li>${first ? (first.is === 'paragraph' ? inline(first.words) : html(first)) : ''}${rest.map(html).join('')}</li>`).join('')
      return block.start === null ? `<ul>${items}</ul>` : `<ol${block.start === 1 ? '' : ` start="${block.start}"`}>${items}</ol>`
    }
    case 'code':
      return `<pre><code${block.language ? ` class="language-${escaped(block.language)}"` : ''}>${escaped(block.text)}</code></pre>`
    case 'rule':
      return '<hr>'
    case 'table':
      return `<table><tbody>${block.rows.map((row) => `<tr>${row.map((cell) => (cell.header ? `<th>${inline(cell.words)}</th>` : `<td>${inline(cell.words)}</td>`)).join('')}</tr>`).join('')}</tbody></table>`
  }
}

/** Empty for an empty text, which empties the field. */
export const markdownToHtml = (markdown: string): string => readMarkdown(markdown).map(html).join('')
export const textThere = (markdown: string, format: TextFormat): string => (format === 'markdown' ? markdown.replace(/[^\P{Cc}\t\n\r]+/gu, '').toWellFormed() : markdownToHtml(markdown))
