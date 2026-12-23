/** RPO-3.2: the diff that is made for a host that gives none: its form, and that it leads from the one text to the other. */
import { describe, expect, test } from 'bun:test'
import { diffLineCounts } from '../gitlab-host-client.ts'
import { unifiedDiff } from '../unified-diff.ts'

const diff = (before: string, after: string) => unifiedDiff(Buffer.from(before), Buffer.from(after))

/** Applies a patch as `patch` does, and fails where a line that is kept or taken away is not there. */
function applied(before: string, patch: string): string {
  const old = before.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const out: string[] = []
  let at = 0
  const lines = patch.split('\n')
  for (const [i, line] of lines.entries()) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$/.exec(line)
    if (hunk) {
      const start = hunk[2] === '0' ? Number(hunk[1]) : Number(hunk[1]) - 1
      while (at < start) out.push(old[at++]!)
      continue
    }
    if (line.startsWith('\\')) continue
    const text = line.slice(1) + (lines[i + 1]?.startsWith('\\') ? '' : '\n')
    if (line[0] === '+') out.push(text)
    else {
      expect(old[at]).toBe(text)
      at++
      if (line[0] === ' ') out.push(text)
    }
  }
  return [...out, ...old.slice(at)].join('')
}

describe('a unified diff', () => {
  test('hunks with three lines around a change; two changes near each other are one', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `l${i + 1}`)
    const changed = lines.map((l) => (l === 'l5' ? 'five' : l === 'l11' ? 'eleven' : l === 'l25' ? 'twenty-five' : l))
    expect(diff(`${lines.join('\n')}\n`, `${changed.join('\n')}\n`)).toEqual({
      additions: 3,
      deletions: 3,
      patch: ['@@ -2,13 +2,13 @@', ' l2', ' l3', ' l4', '-l5', '+five', ' l6', ' l7', ' l8', ' l9', ' l10', '-l11', '+eleven', ' l12', ' l13', ' l14', '@@ -22,7 +22,7 @@', ' l22', ' l23', ' l24', '-l25', '+twenty-five', ' l26', ' l27', ' l28'].join('\n'),
    })
  })

  test('a file that came and one that went, one without a line end, and one that is the same', () => {
    expect(diff('', 'a\nb\n')).toEqual({ additions: 2, deletions: 0, patch: '@@ -0,0 +1,2 @@\n+a\n+b' })
    expect(diff('a\n', '')).toEqual({ additions: 0, deletions: 1, patch: '@@ -1 +0,0 @@\n-a' })
    expect(diff('a\nb', 'a\nb\n')!.patch).toBe('@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b')
    expect(diff('a\n', 'a\n')).toBeNull()
    expect(diff('', '')).toBeNull()
  })

  test('nothing for a binary file', () => {
    expect(unifiedDiff(Uint8Array.from([1, 0, 2]), Buffer.from('a\n'))).toBeNull()
    expect(unifiedDiff(Buffer.from('a\n'), Uint8Array.from([1, 0, 2]))).toBeNull()
  })

  test('200 made-up changes lead from the one text to the other, and the counts are those of the lines', () => {
    let seed = 7
    const upTo = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) % n
    for (let n = 0; n < 200; n++) {
      const a = Array.from({ length: upTo(60) }, () => `l${upTo(12)}`)
      const b = [...a]
      for (let k = 0; k <= upTo(8); k++) {
        const at = upTo(b.length + 1)
        if (upTo(2)) b.splice(at, upTo(4))
        else b.splice(at, 0, ...Array.from({ length: upTo(4) + 1 }, () => `n${upTo(9)}`))
      }
      const [before, after] = [a, b].map((list) => list.join('\n') + (list.length > 0 && upTo(2) ? '\n' : '')) as [string, string]
      const d = diff(before, after)
      if (before === after) {
        expect(d).toBeNull()
        continue
      }
      expect(applied(before, d!.patch)).toBe(after)
      expect(diffLineCounts(d!.patch)).toEqual({ additions: d!.additions, deletions: d!.deletions })
    }
  })

  test('a file that is written anew is shown whole, without comparing each line with each', () => {
    const text = (word: string) => `first\n${Array.from({ length: 20_000 }, (_, i) => `${word}${i}`).join('\n')}\nlast\n`
    const started = performance.now()
    const d = diff(text('a'), text('b'))!
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(d).toMatchObject({ additions: 20_000, deletions: 20_000 })
    expect(d.patch.split('\n').filter((l) => l.startsWith('@@'))).toEqual(['@@ -1,20002 +1,20002 @@'])
    expect(applied(text('a'), d.patch)).toBe(text('b'))
  })
})
