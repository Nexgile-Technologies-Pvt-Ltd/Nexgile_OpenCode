/** Trees by chance, with the signs in them that Markdown could take for its own. The same number gives the same tree. */
import { type Block, type Inline, joined, type ListItem, type Look, LOOKS } from '../text-tree/tree.ts'

const WORDS = [
  'a', 'word', 'Größe', '数量', '🙂', '*', '**', '_', '__', 'snake_case', '~', '~~5', '`', '``', '#', '# x', '1.', '2) y', '-', '- z', '+', '>', '> q', '=', '===', '---', '|', 'a|b', '[', ']', '](', '[x]', '[ ]', '(b)', 'http://x.test/_a_?b=c', 'www.x.test', '!', '![', '<', '<b>', '</u>',
  '<!-- c -->', '&', '&amp;', '&#65;', '&lt', '\\', '\\*', 'C:\\temp\\new', '"quoted"', '(round)', '...', '100%', '$1', '{x}', ':-)', '@somebody', '[[x', 'x]]', '5 * 3 * 2', '* * *', 'a*b*c', "O'Neill", '2<3', 'x>y', '\u00a0', '–',
  // what only a model means with it
  '$x^2$', '$5', '$', '\\(a\\)', '\\[b\\]', 'x^2', '^', 'H~2~O', '2*3*4', '[^1]', '[^1]: note', '•', '• point', '· a', '– a', ': means', '##x', '| a | b |', '|', '<b>b</b>', '<br>', '<sub>', '&alpha;', '&copy;', '[!INFO]', '☐',
]
const LINKS = ['https://example.test/a_b(c)?x=1&y=2', 'https://example.test/', 'mailto:kim@kunde.test', 'http://example.test/ä b'.replace(' ', '%20'), 'https://example.test/?a=1&amp;b=2']

export function madeTree(seed: number): Block[] {
  let state = seed * 2654435761 + 1
  const chance = (most: number): number => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9
    return ((state ^ (state >>> 13)) >>> 0) % most
  }
  const one = <T>(all: readonly T[]): T => all[chance(all.length)]!
  const text = (): string => Array.from({ length: 1 + chance(3) }, () => one(WORDS)).join(chance(2) ? ' ' : '')
  const look = (): Look => {
    if (chance(2)) return {}
    const all: Look = Object.fromEntries(LOOKS.filter(() => chance(5) === 0).map((name) => [name, true]))
    return { ...all, ...(chance(5) === 0 && { link: one(LINKS) }) }
  }
  const line = (withBreaks: boolean): Inline[] => {
    const all = Array.from({ length: 1 + chance(5) }, (): Inline => {
      const kind = chance(14)
      if (kind === 0 && withBreaks) return { kind: 'break' }
      if (kind === 1) return { kind: 'mention', id: one(['712020:ab-cd', 'mia', 'a b(c)/d%', 'ü@x']), name: one(['Mia Member', 'O_Neill *x*', 'A [b]', '<b>']) }
      if (kind === 2) return { kind: 'part', what: 'macro "toc"', id: '1a2b3c4d' }
      const spoken = look()
      const words = text()
      // code in one line holds no lonely room at its ends, and a code of nothing but room is none. In a cell, none can hold "\\|"
      return { kind: 'text', text: spoken.code ? words.trim().replaceAll('\\|', '|') || 'x' : words, ...spoken }
    })
    return tidy(all)
  }
  const blocks = (depth: number): Block[] => Array.from({ length: 1 + chance(3) }, () => block(depth)).filter((entry) => !('inside' in entry) || entry.inside.length > 0)
  const item = (depth: number, isTask: boolean): ListItem => {
    const all = blocks(depth + 1)
    const first: Block = { kind: 'paragraph', inside: [{ kind: 'text', text: 'entry' }] }
    return { blocks: isTask ? [first, ...all.filter(({ kind }) => kind !== 'paragraph')] : all.length > 0 ? all : [first], done: isTask ? chance(2) === 0 : null }
  }
  const block = (depth: number): Block => {
    switch (chance(depth > 2 ? 4 : 10)) {
      case 0: return { kind: 'heading', level: (1 + chance(6)) as 1, inside: line(false) }
      case 1: return { kind: 'code', text: one(['a\n\n  b', '```\nx\n```', '# no', '  in', 'x']), language: one([null, 'sql', 'c++']) }
      case 4: return { kind: 'quote', blocks: blocks(depth + 1).concat([{ kind: 'paragraph', inside: [{ kind: 'text', text: 'said' }] }]) }
      case 5:
      case 6: {
        const isNumbered = chance(2) === 0
        const isTask = !isNumbered && chance(3) === 0
        return { kind: 'list', isNumbered, from: isNumbered ? one([1, 1, 7]) : 1, items: Array.from({ length: 1 + chance(3) }, () => item(depth, isTask)) }
      }
      case 7: {
        const width = 1 + chance(3)
        const row = () => Array.from({ length: width }, () => line(true))
        const head = chance(3) ? row() : null
        return { kind: 'table', sides: Array.from({ length: width }, () => one([null, 'left', 'center', 'right'] as const)), head: head?.every((cell) => cell.length === 0) ? null : head, rows: Array.from({ length: 1 + chance(3) }, row) }
      }
      case 8: return { kind: 'line' }
      case 9: return { kind: 'part', what: 'macro "toc"', id: '1a2b3c4d' }
      default: {
        const inside = line(true)
        return inside.length === 1 && inside[0]!.kind === 'part' ? inside[0]! : { kind: 'paragraph', inside }
      }
    }
  }
  return blocks(0)
}

/** What nobody can see is not compared: room at the ends of bold letters, at the ends of a line, and twice in a row. */
export function tidy(inside: readonly Inline[]): Inline[] {
  const spoken = inside.map((piece): Inline => {
    if (piece.kind !== 'text' || piece.code) return piece
    return /^\s*$/.test(piece.text) ? { kind: 'text', text: piece.text, ...(piece.link !== undefined && { link: piece.link }) } : piece
  })
  const all = joined(spoken).map((piece, index, others): Inline => {
    if (piece.kind !== 'text' || piece.code) return piece
    const [before, after] = [others[index - 1], others[index + 1]]
    let { text } = piece
    if (!before || before.kind === 'break') text = text.trimStart()
    if (!after || after.kind === 'break') text = text.trimEnd()
    return { ...piece, text }
  })
  const once = joined(all)
  return JSON.stringify(once) === JSON.stringify(inside) ? once : tidy(once)
}
