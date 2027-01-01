/**
 * Made-up changes of files for the places of comments (PRQ-3): lines changed, put in, taken out and moved, files renamed, names with a space and an umlaut,
 * Windows line endings, no last line break. Every line of a file is another one, so that the text says at which line a comment stands.
 */
export interface MadeUpFile {
  before: { path: string; text: string }
  after: { path: string; text: string }
  /** A line of the change: its text, and the numbers that it has in the version of `side`. */
  target: { side: 'new' | 'old'; line: number; code: string }
}

/** Numbers that are the same in each run (mulberry32). */
export function dice(seed: number): (below: number) => number {
  let a = seed
  return (below) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
}

export function madeUpFile(name: string, roll: (below: number) => number): MadeUpFile {
  let made = 0
  const line = (what: string) => `  const ${what}_${++made} = ${roll(1_000_000)} // ${name}`
  const old = Array.from({ length: 30 + roll(90) }, () => line('kept'))
  const now = [...old]
  const added: string[] = []
  const at = () => roll(now.length)
  for (let i = 0; i < 2 + roll(3); i++) {
    const kind = roll(4)
    if (kind === 0) added.push((now[at()] = line('changed')))
    else if (kind === 1) {
      const block = Array.from({ length: 1 + roll(6) }, () => line('added'))
      now.splice(at(), 0, ...block)
      added.push(...block)
    } else if (kind === 2) now.splice(at(), 1 + roll(5))
    else {
      const block = now.splice(at(), 3 + roll(8))
      now.splice(roll(now.length + 1), 0, ...block)
    }
  }
  if (added.every((l) => !now.includes(l))) {
    const last = line('added')
    now.splice(at(), 0, last)
    added.push(last)
  }
  const gone = old.filter((l) => !now.includes(l))
  const isOld = gone.length > 0 && roll(4) === 0
  const there = isOld ? gone : added.filter((l) => now.includes(l))
  const code = there[roll(there.length)]!
  const [end, last] = [roll(5) === 0 ? '\r\n' : '\n', roll(5) > 0]
  const text = (lines: string[]) => lines.join(end) + (last ? end : '')
  const folder = ['src', 'src/Größe und Länge', 'app/deep/er'][roll(3)]!
  const path = `${folder}/${name}.ts`
  return {
    before: { path, text: text(old) },
    after: { path: roll(3) === 0 ? `${folder}/moved ${name}.ts` : path, text: text(now) },
    target: { side: isOld ? 'old' : 'new', line: (isOld ? old : now).indexOf(code) + 1, code },
  }
}
