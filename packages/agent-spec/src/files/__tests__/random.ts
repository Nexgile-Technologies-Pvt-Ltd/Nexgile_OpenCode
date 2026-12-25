/** Random changes with a fixed seed, for the tests of the writer: the same seed gives the same changes on every machine. */

export type Random = (below: number) => number
export function randomFrom(seed: number): Random {
  let state = seed >>> 0
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
}
export const pick = <T>(random: Random, list: readonly T[]): T => list[random(list.length)]!

type Path = (string | number)[]
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Texts that are hard to write: words that YAML reads in its own way, signs, spaces, lines and other scripts. */
const TEXTS = [
  'plain', '', ' ', 'yes', 'null', '~', '0123', '1.10', '-', '- a', 'a: b', 'a #b', '#', '${input.x}', '{a}', '[a', "it's", '"quoted"', "'", '\\', 'back\\slash', '*a', '&a', '!a', '%a', '@a', '`a`', '|', '>', '? a', ':', 'a:', '---', '...', '<<', '=',
  'two\nlines', 'two\nlines\n', 'three\n\n\n', '\n', '\nbegins empty', '  begins with spaces\nand goes on', ' \nspaces', 'a\n  b\nc\n', 'tab\there', '\ttab\nline', 'ends with space \nx', 'line with # sign\n# comment?\n', '---\nx: 1\n---\n', 'العنوان', '标题', '😀', 'a\u0000b', 'a\u200bb', '\ufeffa', 'a\u2028b', 'a\u0085b', '2027-01-31', '12:30', '1_000', '0x1F', '1e5', '.5', '+1', 'x'.repeat(300), 'word '.repeat(60).trim(), '\r\n', 'a\rb',
]

export function randomValue(random: Random, depth = 0): unknown {
  switch (random(depth > 2 ? 6 : 9)) {
    case 0: return random(2) === 0
    case 1: return random(1_000) - 500
    case 2: return null
    case 6: return Array.from({ length: random(4) }, () => randomValue(random, depth + 1))
    case 7: return Object.fromEntries(Array.from({ length: random(4) }, (_, index) => [pick(random, ['id', 'title', `f${index}`, 'with space', 'yes', '1', 'a-b']), randomValue(random, depth + 1)]))
    default: return pick(random, TEXTS)
  }
}

function placesIn(value: unknown, path: Path = []): Path[] {
  if (typeof value !== 'object' || value === null) return [path]
  return [path, ...Object.entries(value).flatMap(([name, item]) => placesIn(item, [...path, Array.isArray(value) ? Number(name) : name]))]
}
const at = (value: unknown, path: Path) => path.reduce((inner, name) => (inner as Record<string | number, unknown>)[name], value)

/** Changes one thing in a copy of the value: a field, an item, an order, or where an item stands. It says what it did. */
export function changeSomething(random: Random, before: unknown): { value: unknown; what: string } {
  const value = structuredClone(before)
  const places = placesIn(value)
  for (;;) {
    const path = pick(random, places)
    const target = at(value, path)
    const parent = path.length === 0 ? undefined : (at(value, path.slice(0, -1)) as Record<string | number, unknown>)
    const where = path.join('.')
    switch (random(8)) {
      case 0:
      case 1:
        if (!parent) continue
        parent[path.at(-1)!] = randomValue(random)
        return { value, what: `another value at ${where}` }
      case 2:
        if (!parent || (path.length === 1 && Object.keys(parent).length === 1)) continue
        if (Array.isArray(parent)) parent.splice(path.at(-1) as number, 1)
        else delete parent[path.at(-1)!]
        return { value, what: `without ${where}` }
      case 3:
        if (!isGroup(target)) continue
        target[pick(random, ['description', 'title', 'x-new', 'when', 'yes'])] = randomValue(random)
        return { value, what: `a new field in ${where}` }
      case 4:
        if (!Array.isArray(target)) continue
        target.splice(random(target.length + 1), 0, target.length > 0 && random(2) === 0 ? structuredClone(pick(random, target)) : randomValue(random))
        return { value, what: `a new item in ${where}` }
      case 5:
        if (!Array.isArray(target) || target.length < 2) continue
        target.splice(random(target.length), 0, ...target.splice(random(target.length), 1))
        return { value, what: `another order in ${where}` }
      case 6: {
        // A step moves into another list.
        const lists = places.filter((other) => Array.isArray(at(value, other)) && other.join('.') !== path.slice(0, -1).join('.') && !other.join('.').startsWith(where))
        if (!Array.isArray(parent) || lists.length === 0) continue
        const list = pick(random, lists)
        const into = at(value, list) as unknown[]
        const [item] = parent.splice(path.at(-1) as number, 1)
        into.splice(random(into.length + 1), 0, item)
        return { value, what: `${where} moved into ${list.join('.')}` }
      }
      default:
        if (typeof target !== 'string' || !parent) continue
        parent[path.at(-1)!] = random(2) === 0 ? `${target}x` : target.replace(/\w+/, 'other')
        return { value, what: `a longer text at ${where}` }
    }
  }
}

/** The text with blank lines and comments of a person between its lines, wherever YAML can have them. */
export function decorate(random: Random, text: string, isSame: (text: string) => boolean): string {
  let lines = text.split('\n')
  for (let round = 0; round < 12; round++) {
    const line = random(lines.length)
    const next = [...lines]
    const indent = /^ */.exec(lines[line]!)![0]
    const comment = `# note ${round}`
    switch (random(4)) {
      case 0: next.splice(line, 0, ''); break
      case 1: next.splice(line, 0, `${indent}${comment}`); break
      case 2: next.splice(line, 0, `${' '.repeat(random(8))}${comment}`, ''); break
      default: if (lines[line] !== '') next[line] = `${lines[line]} ${comment}`
    }
    if (isSame(next.join('\n'))) lines = next
  }
  return lines.join('\n')
}
