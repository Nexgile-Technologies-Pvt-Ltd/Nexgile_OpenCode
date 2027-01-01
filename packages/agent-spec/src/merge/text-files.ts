/** The pieces of the files that are not YAML: a policy file's statements, and the paragraphs of a text for people. */

/** The paragraphs of a text, each with the blank lines before it. A fenced block (``` or ~~~) is one piece, with the blank lines in it. */
import { startOf } from '../cut/index.ts'
export function paragraphs(text: string): string[] {
  const pieces: string[] = []
  let piece = ''
  let written = false
  let fence: string | null = null
  for (const line of lines(text)) {
    const empty = line.trim() === ''
    if (empty && written && fence === null) {
      pieces.push(piece)
      piece = ''
      written = false
    }
    piece += line
    if (!empty) written = true
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark && fence === null) fence = mark
    else if (mark && fence !== null && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null
  }
  if (piece !== '') pieces.push(piece)
  return pieces
}

/** The lines of a text, each with its line end. */
export function lines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/**
 * The statements of a Cedar file, each with the comments and blank lines before it and the rest of its last line. A `;` in a string or
 * a comment ends nothing. What follows the last statement is a piece of its own.
 */
export function statements(text: string): string[] {
  const pieces: string[] = []
  let start = 0
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '"') {
      i++
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      i++
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === ';') {
      i++
      // A comment behind the statement belongs to it.
      const rest = /^[ \t]*(?:\/\/[^\n]*)?(?:\n|$)/.exec(text.slice(i, i + 4_000))
      if (rest) i += rest[0].length
      pieces.push(text.slice(start, i))
      start = i
    } else i++
  }
  if (start < text.length) pieces.push(text.slice(start))
  return pieces
}

/** What names a statement for a person: its `@id`, or its first line. */
export function statementName(statement: string): string {
  const id = /@id\(\s*"((?:[^"\\]|\\.)*)"\s*\)/.exec(statement)?.[1]
  if (id !== undefined) return id
  const line = lines(statement).find(text => text.trim() !== '' && !text.trimStart().startsWith('//'))
  return startOf((line ?? statement).trim(), 120)
}
