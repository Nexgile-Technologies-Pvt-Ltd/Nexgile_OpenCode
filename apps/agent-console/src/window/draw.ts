/** Draws with the elements of the browser, and never from a text with HTML in it. What an agent says is drawn by `answer.ts`. */
import { written } from '@nexgile/agent-spec/signs'
import { put } from './put.ts'

/** Without the signs that nobody sees: they could turn a word around, and a visitor cannot know what `[U+202E]` means. */
const seen = (text: string): string => written(text, () => '')

type Sets<Name extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[Name], 'style'>>
export type Inside = Node | string | null | false

export function make<Name extends keyof HTMLElementTagNameMap>(tag: Name, set: Sets<Name> = {}, ...inside: Inside[]): HTMLElementTagNameMap[Name] {
  const made = put(document.createElement(tag), set)
  made.append(...inside.filter((one) => one !== null && one !== false))
  return made
}

/** Lines of 24 by 24. The words stand beside it, or in the name of the button around it. */
export function icon(...lines: string[]): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const line of lines) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', line)
    svg.append(path)
  }
  return svg
}

/** What somebody has typed, as it was typed. */
export const typed = seen
