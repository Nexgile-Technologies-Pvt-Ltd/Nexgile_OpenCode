/**
 * A person's own message keeps what they typed or pasted (`Markdown`'s `asTyped`).
 *
 * Their links, lists and blocks of code are drawn, and the agent gets every sign. But Markdown took signs away that nobody had meant as Markdown, so the
 * person read something else than what they had sent: `2*3*4` was "234", `__init__` a bold "init", a path such as `src/*` beside another lost its stars, `\d+\.\d+` its strokes,
 * and lines of code stood without their indentation, which in Python is another program.
 *
 * - The spaces at the beginning of a line stay, and so do strokes before a sign.
 * - Stars, lines and waves that stand in the middle of a word, beside a slash, or around the name of something in code are these signs.
 */
import type { Element, Root as HtmlRoot } from 'hast'
import type { Plugin } from 'unified'
import type { Parent, PhrasingContent, Root, RootContent, Text } from 'mdast'

const WORD = /[\p{L}\p{N}_]/u
/** They write no space around a word, so bold words stand in the middle of others. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u
const isOfWord = (sign: string | undefined): boolean => sign !== undefined && WORD.test(sign) && !NO_SPACES.test(sign)

/** The signs around `node` when they are signs and no Markdown, such as `**`. */
function meantAsSigns(node: RootContent, source: string): string | null {
  if (node.type !== 'emphasis' && node.type !== 'strong' && node.type !== 'delete') return null
  const from = node.position?.start.offset, to = node.position?.end.offset
  if (from === undefined || to === undefined) return null
  const signs = /^(?:\*\*?|__?|~~?)/.exec(source.slice(from, to))?.[0]
  if (!signs || source.slice(to - signs.length, to) !== signs) return null
  const inside = source.slice(from + signs.length, to - signs.length)
  const [before, after] = [source[from - 1], source[to]]
  const isInWord = isOfWord(before) && isOfWord(after)
  const isPath = [before, after, inside[0], inside.at(-1)].some((sign) => sign === '/' || sign === '\\')
  const isName = signs === '__' && /^[a-z\d_]+$/.test(inside)
  return isInWord || isPath || isName ? signs : null
}

/** Spaces that Markdown's way to HTML leaves alone at the beginning of a line, until `rehypeAsTyped` puts the typed ones back. */
const HELD = { ' ': '\u00a0', '\t': '\u2003' } as const
const hold = (spaces: string): string => spaces.replace(/[ \t]/g, (space) => HELD[space as keyof typeof HELD])

/** `isPlain`: nothing of Markdown stands before the lines of the paragraph, as in a list or a quotation. */
function keep(parent: Parent, source: string, isPlain: boolean): void {
  const made: RootContent[] = []
  for (const child of parent.children) {
    if (child.type === 'text') {
      made.push(typed(child, source, isPlain))
      continue
    }
    // in a cell a stroke stands before the line that would end it
    if ('children' in child && child.type !== 'table') keep(child as Parent, source, isPlain && child.type !== 'list' && child.type !== 'blockquote' && child.type !== 'footnoteDefinition')
    const signs = meantAsSigns(child, source)
    if (signs) made.push({ type: 'text', value: signs }, ...(child as Parent).children, { type: 'text', value: signs })
    else made.push(child)
  }
  parent.children = made as PhrasingContent[]
}

function typed(text: Text, source: string, isPlain: boolean): Text {
  // what another part has put there, such as a link, has no place in the source
  let from = text.position?.start.offset, to = text.position?.end.offset
  if (from === undefined || to === undefined) return text
  if (isPlain) {
    from -= /(?:^|\n)([ \t]+)$/.exec(source.slice(0, from))?.[1]!.length ?? 0
    if (source[to - 1] === '\n') to += /^[ \t]*/.exec(source.slice(to))![0].length
  }
  const as = source.slice(from, to).replace(/\r\n?/g, '\n')
  if (!isPlain && as.includes('\n')) return text
  return { ...text, value: as.replace(/(^|\n)([ \t]+)/g, (_, start: string, spaces: string) => start + (start === '' && from! > 0 && !/[\r\n]/.test(source[from! - 1]!) ? spaces : hold(spaces))) }
}

const remarkAsTyped: Plugin<[], Root> = () => (tree, file) => keep(tree, String(file), true)

/** The spaces as they were typed: a marked part of the message is copied as it was. */
const rehypeAsTyped: Plugin<[], HtmlRoot> = () => function back(tree: HtmlRoot | Element): void {
  for (const child of tree.children) {
    if (child.type === 'text') child.value = child.value.replace(/(?<=^|\n)[\u00a0\u2003]+/g, (held) => held.replaceAll('\u00a0', ' ').replaceAll('\u2003', '\t'))
    else if (child.type === 'element') back(child)
  }
}

export interface AsTyped {
  remark: Plugin<[], Root>
  rehype: Plugin<[], HtmlRoot>
}

/** For `<Markdown asTyped={AS_TYPED}>`. */
export const AS_TYPED: AsTyped = { remark: remarkAsTyped, rehype: rehypeAsTyped }
