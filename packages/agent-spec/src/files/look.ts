/**
 * One file as it is, for showing it: a file with mistakes, and one from a newer version of the format, say something too. Nothing here
 * is checked, so whoever reads the value expects anything. What may run comes from `readPackage`.
 */
import { isMap, isScalar, isSeq, type Node, type Pair } from 'yaml'
import { PACKAGE_PARTS, partOfPath, type ProblemPath } from '../schema/index.ts'
import { isNoText, wordsOf } from './bytes.ts'
import { contentOf, type PackageFiles } from './read.ts'
import { decode, placesOf } from './text.ts'

export interface Lines {
  /** From 1, both of them included. */
  from: number
  to: number
  text: string
}

export interface FileLook {
  /** What the file says. `undefined` when it is no YAML. */
  value: unknown
  /** The lines of a part of the file, with the comment right above it. The whole file for the path `[]`. */
  linesOf(path: ProblemPath): Lines | undefined
}

/** Null when there is no such file, or it holds no text. A file of a skill that is no text has a value and no lines. */
export function lookAt(files: PackageFiles, path: string): FileLook | null {
  const bytes = files.get(path)
  const part = partOfPath(path)
  if (!bytes || !part) return null
  const decoded = decode(bytes)
  if (PACKAGE_PARTS[part.part].format === 'file') {
    const value = wordsOf(bytes)
    return { value, linesOf: (at) => (at.length === 0 && decoded.ok && !isNoText(value) ? whole(decoded.file.text) : undefined) }
  }
  if (!decoded.ok) return null
  const { text } = decoded.file
  const content = contentOf(PACKAGE_PARTS[part.part].format, text)
  if ('message' in content) return { value: undefined, linesOf: (at) => (at.length === 0 ? whole(text) : undefined) }
  const { yaml, yamlStart, value } = content
  return {
    value,
    linesOf(at) {
      if (at.length === 0) return whole(text)
      const found = yaml && partOf(yaml.document.contents as Node | null, at)
      return found ? cut(text, yamlStart + found.from, yamlStart + found.to) : undefined
    },
  }
}

const whole = (text: string): Lines => cut(text, 0, text.length)

/** Where a part begins and ends in the text of the YAML. A field begins with its name. */
function partOf(root: Node | null, path: ProblemPath): { from: number; to: number } | undefined {
  let node: Node | null | undefined = root
  let from = 0
  for (const name of path) {
    if (isMap(node)) {
      const pair: Pair<Node, Node | null> | undefined = (node.items as Pair<Node, Node | null>[]).find(({ key }) => isScalar(key) && key.value === name)
      if (!pair) return undefined
      from = pair.key.range![0]
      node = pair.value ?? pair.key
    } else if (isSeq(node) && typeof name === 'number') {
      node = node.items[name] as Node | null | undefined
      if (!node) return undefined
      from = node.range![0]
    } else return undefined
  }
  return node?.range ? { from, to: Math.max(from, node.range[1]) } : undefined
}

/** Whole lines, without empty ones at the end. */
function cut(text: string, from: number, to: number): Lines {
  const at = placesOf(text)
  const lines = text.split('\n')
  let first = at(from).line
  while (first > 1 && /^\s*#/.test(lines[first - 2]!)) first--
  let last = Math.max(first, at(Math.max(from, to - 1)).line)
  while (last > first && lines[last - 1]!.trim() === '') last--
  return { from: first, to: last, text: lines.slice(first - 1, last).join('\n') }
}
