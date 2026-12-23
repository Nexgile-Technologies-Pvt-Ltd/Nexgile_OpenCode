/**
 * RPO-4 (#973): a diff of several files as `git diff` writes it (Bitbucket gives one for a whole comparison), taken apart
 * into the part of each file, in the form that GitHub and GitLab give: the hunks, without the lines before them.
 */

/** Ends a path that Git put into quotes; three digits are one byte of its UTF-8. */
function unquoted(text: string): string {
  if (!text.startsWith('"')) return text
  const bytes: number[] = []
  const inside = Buffer.from(text.slice(1, text.lastIndexOf('"')))
  const letters: Readonly<Record<string, number>> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 }
  for (let i = 0; i < inside.length; i++) {
    if (inside[i] !== 92) {
      bytes.push(inside[i]!)
      continue
    }
    const octal = /^[0-3][0-7]{2}/.exec(inside.toString('latin1', i + 1, i + 4))
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8))
      i += 3
    } else {
      const letter = String.fromCharCode(inside[++i] ?? 92)
      bytes.push(letters[letter] ?? letter.charCodeAt(0))
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

/** The path of a `--- a/…` or `+++ b/…` line; null for `/dev/null`. A tab ends a path with a space in it. */
function pathOf(line: string): string | null {
  const path = unquoted(line.slice(4).replace(/\t$/, ''))
  return path === '/dev/null' ? null : path.slice(2)
}

/** The hunks of each file by its path (where it was, for one that is gone); a file without hunks, such as an image, is not in it. */
export function patchesOf(diff: string): Map<string, string> {
  const out = new Map<string, string>()
  const lines = diff.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.startsWith('--- ') || !lines[i + 1]?.startsWith('+++ ') || !lines[i + 2]?.startsWith('@@ ')) continue
    const path = pathOf(lines[i + 1]!) ?? pathOf(lines[i]!)
    const start = (i += 2)
    // a hunk says how many lines it has: a line that is taken away may itself look like the head of a file
    for (;;) {
      const [, old = '1', now = '1'] = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(lines[i] ?? '') ?? []
      if (!lines[i]?.startsWith('@@ ')) break
      let [a, b] = [Number(old), Number(now)]
      i++
      while (i < lines.length && (a > 0 || b > 0 || lines[i]!.startsWith('\\'))) {
        const sign = lines[i]![0]
        if (sign !== '+' && sign !== '\\') a--
        if (sign !== '-' && sign !== '\\') b--
        i++
      }
      // the line after the last one that says that no line break ends it
      if (lines[i]?.startsWith('\\')) i++
    }
    if (path) out.set(path, lines.slice(start, i).join('\n'))
    i--
  }
  return out
}
