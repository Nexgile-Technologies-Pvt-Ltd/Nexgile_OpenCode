/**
 * The words of a command line as three shells read them: bash and its relatives, the command prompt of Windows, and PowerShell. People paste
 * what a browser or a guide of a service gave them, so what only one shell would refuse is read as it was meant. Nothing is ever run.
 */

/** How a variable of the shell is written in a word: `$ID`, `%ID%` and `$env:ID` are all `{{ID}}`. */
const variable = (name: string): string => `{{${name}}}`

type Shell = 'sh' | 'cmd' | 'powershell'
const shellOf = (text: string): Shell => (/\^[ \t]*(?:\n|$)|\^"/.test(text) ? 'cmd' : /`[ \t]*(?:\n|$)|\$env:\w/i.test(text) ? 'powershell' : 'sh')

/** What stands in front of a command when somebody copied it from a screen. */
const PROMPT = /^[ \t]*(?:\$|>|PS(?: [^>\n]{0,200})?>|[A-Za-z]:\\[^>\n]{0,200}>)[ \t]+(?=\S)/gm

const ANSI: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' }

/** Takes the carets of the command prompt away. In quotes they stand for themselves. */
function withoutCarets(text: string): string {
  let result = ''
  let inQuotes = false
  for (let at = 0; at < text.length; at++) {
    const letter = text[at]!
    if (letter === '%') {
      // not the `%C3%BC` of an address: a name begins with three letters
      const [whole, name] = /^%([A-Z_]{3}[A-Z0-9_]*)%/i.exec(text.slice(at, at + 200)) ?? []
      if (whole !== undefined) { result += variable(name!); at += whole.length - 1; continue }
    }
    if (letter === '^' && !inQuotes) {
      const next = text[at + 1]
      at++
      if (next === undefined) break
      // the end of the line goes, and what the browser wrote for a real one stays: `^` and two of them
      if (next === '\n') { if (text[at + 1] === '\n') { result += '\n'; at++ } continue }
      if (/[ \t]/.test(next) && /^[ \t]*\n/.test(text.slice(at))) { at += /^[ \t]*\n/.exec(text.slice(at))![0].length - 1; continue }
      result += next
      continue
    }
    if (letter === '"' && text[at - 1] !== '\\') inQuotes = !inQuotes
    // two lines without a caret between them are two commands
    result += letter
  }
  return result
}

/** The commands of a text, each as its words. What stands behind a pipe or a redirection belongs to another program, and is none. */
export function commandsIn(given: string): string[][] {
  const text = given.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/\u00a0/g, ' ').replace(PROMPT, '')
  const shell = shellOf(text)
  const line = shell === 'cmd' ? withoutCarets(text) : text
  const commands: string[][] = []
  let words: string[] = []
  let word: string | null = null
  let isFile = false
  const add = (more: string) => { word = (word ?? '') + more }
  const endWord = () => {
    if (word !== null && !isFile) words.push(word)
    if (word !== null) isFile = false
    word = null
  }
  const endCommand = () => { endWord(); isFile = false; if (words.length > 0) commands.push(words); words = [] }
  /** `$ID`, `${ID}` and `$env:ID` at this place, or nothing. Gives how many letters they take. */
  const variableAt = (at: number): number => {
    const found = (shell === 'powershell' ? /^\$(?:env:)?(\w+)|^\$\{(?:env:)?(\w+)\}/i : /^\$([A-Za-z_]\w*)|^\$\{([A-Za-z_]\w*)[^{}\n]{0,200}\}/).exec(line.slice(at, at + 300))
    if (!found) return 0
    add(variable((found[1] ?? found[2])!))
    return found[0].length
  }
  for (let at = 0; at < line.length; at++) {
    const letter = line[at]!
    const next = line[at + 1]
    if (letter === "'" || (letter === '$' && next === "'" && shell === 'sh')) {
      const isAnsi = letter === '$'
      add('')
      for (at += isAnsi ? 2 : 1; at < line.length; at++) {
        const inner = line[at]!
        if (inner === "'") { if (shell === 'powershell' && line[at + 1] === "'") { add("'"); at++; continue } break }
        if (!isAnsi || inner !== '\\') { add(inner); continue }
        const [whole, , code] = /^\\(u([0-9a-fA-F]{1,4})|x([0-9a-fA-F]{1,2}))/.exec(line.slice(at, at + 6)) ?? []
        if (whole !== undefined) { add(String.fromCharCode(Number.parseInt(code ?? whole.slice(2), 16))); at += whole.length - 1; continue }
        at++
        add(ANSI[line[at] ?? ''] ?? `\\${line[at] ?? ''}`)
      }
    } else if (letter === '"') {
      add('')
      for (at++; at < line.length; at++) {
        const inner = line[at]!
        if (inner === '"') { if (shell !== 'sh' && line[at + 1] === '"') { add('"'); at++; continue } break }
        if (inner === '\\') {
          const after = line[at + 1]
          if (after === '\n') { at++; continue }
          if (after === '"' || after === '\\' || (shell === 'sh' && (after === '$' || after === '`'))) { add(after); at++; continue }
          add('\\')
        } else if (inner === '`' && shell === 'powershell') { const after = line[++at]; if (after !== '\n') add(ANSI[after ?? ''] !== undefined && /[nrt]/.test(after!) ? ANSI[after!]! : (after ?? '')) }
        else if (inner === '$' && shell !== 'cmd') { const taken = variableAt(at); if (taken === 0) add(inner); else at += taken - 1 }
        else add(inner)
      }
    } else if (letter === '\\' && shell === 'sh') {
      at++
      if (next === '\n') { endWord(); continue }
      // a space behind the last sign of the line: it was meant to go on
      const blank = /^[ \t]+\n/.exec(line.slice(at, at + 40))
      if (blank) { at += blank[0].length - 1; endWord(); continue }
      if (next !== undefined) add(next)
    } else if (letter === '`' && shell === 'powershell') {
      const blank = /^[ \t]*\n/.exec(line.slice(at + 1, at + 40))
      if (blank) { at += blank[0].length; endWord(); continue }
      if (next !== undefined) { add(next); at++ }
    } else if (letter === '$' && shell !== 'cmd') { const taken = variableAt(at); if (taken === 0) add(letter); else at += taken - 1 }
    else if (letter === ' ' || letter === '\t') endWord()
    else if (letter === '\n' || letter === ';') endCommand()
    else if (letter === '|') { endCommand(); if (next === '|') at++ }
    else if (letter === '&') {
      if (next === '&') { endCommand(); at++ }
      // an address without quotes: `…/invoices?customer=c-1&open=true`
      else if (word !== null && next !== undefined && /[\w%{$[]/.test(next)) add(letter)
      else endCommand()
    } else if (letter === '>' && (word === null || /^\d$/.test(word))) { word = null; if (next === '>') at++; if (line[at + 1] === '&') at++; isFile = true }
    else if (letter === '#' && word === null && shell !== 'cmd') { while (at + 1 < line.length && line[at + 1] !== '\n') at++ }
    else add(letter)
  }
  endCommand()
  return commands
}

/** A word for bash, in quotes when it needs them. */
export const quoted = (word: string): string => (/^[\w@%+=:,./{}•-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)
