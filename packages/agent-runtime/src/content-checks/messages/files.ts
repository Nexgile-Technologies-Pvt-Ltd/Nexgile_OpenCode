/**
 * What a command prints of files that a rule names (CTL-13): the lines that a search found in them (`keys/a.pem:12:…`), their part of a diff, and their part of
 * what `head` and `tail` print of several files. A command that names such a file itself is stopped before it runs; this is for those that go through a folder.
 */
import { type Found, type ReadyCheck, ruleOfFile } from './check.ts'

/** No system opens a file by a longer one: what stands there is no path. */
const LONGEST_PATH = 4_096
/** The line that begins the part of a file: `diff --git a/x b/x`, `==> x <==`. */
const DIFF = /^diff --(?:git a\/.+ b\/(.+)|(?:cc|combined) (.+))$/
const HEAD = /^==> (.+) <==$/
/** What stands in the part of a diff; the first other line ends it. */
const OF_DIFF = /^(?:[ +\-@\\]|index |new file |deleted file |old mode |new mode |similarity |dissimilarity |rename |copy |Binary |GIT binary |literal |delta |$)/
/** A search puts the file's name before each line that it found, and before those around it: `x:12:words`, `x:words`, `x-11-words`. */
const FOUND = [/^([^:\0]+?):/, /^(.+?)-\d+-/] as const

export function withoutFiles(text: string, ready: ReadyCheck): { text: string; found: Found[] } {
  if (ready.files.length === 0) return { text, found: [] }
  const found = new Map<string, Found>()
  const paths = new Map<string, ReturnType<typeof ruleOfFile>>()
  const ruleOf = (path: string) => {
    if (path.length > LONGEST_PATH) return null
    if (!paths.has(path)) paths.set(path, ruleOfFile(ready, path))
    return paths.get(path)!
  }
  /** Whether what stands there is left out. */
  const holds = (path: string, rule: NonNullable<ReturnType<typeof ruleOfFile>>): boolean => {
    const did = rule.then === 'note' ? 'note' : 'hide'
    const one = found.get(rule.id) ?? { rule: rule.id, name: rule.name, kind: 'file' as const, did, count: 0, keys: [] as string[] }
    const key = `file:${rule.id}:${path}`
    if (!one.keys.includes(key)) {
      one.keys.push(key)
      one.count++
    }
    found.set(rule.id, one)
    return did === 'hide'
  }

  const out: string[] = []
  let part: { of: 'diff' | 'head'; isOut: boolean } | null = null
  let last = ''
  for (const line of text.split('\n')) {
    const diff = DIFF.exec(line)
    const begins = diff?.[1] ?? diff?.[2] ?? HEAD.exec(line)?.[1]
    if (begins !== undefined) {
      const rule = ruleOf(begins)
      part = { of: diff ? 'diff' : 'head', isOut: rule !== null && holds(begins, rule) }
      out.push(line)
      if (part.isOut) out.push(sentence(rule!.name))
      last = ''
      continue
    }
    if (part?.of === 'diff' && !OF_DIFF.test(line)) part = null
    if (part) {
      if (!part.isOut) out.push(line)
      continue
    }
    const named = FOUND.map((shape) => shape.exec(line)?.[1]).find((path) => path !== undefined && ruleOf(path) !== null)
    if (named !== undefined && holds(named, ruleOf(named)!)) {
      // one sentence for all lines of a file that stand together
      if (last !== named) out.push(`${named}: ${sentence(ruleOf(named)!.name)}`)
      last = named
      continue
    }
    last = ''
    out.push(line)
  }
  return { text: found.size === 0 ? text : out.join('\n'), found: [...found.values()] }
}

const sentence = (rule: string): string => `[left out: the rule “${rule}” does not let this file go to a model]`
