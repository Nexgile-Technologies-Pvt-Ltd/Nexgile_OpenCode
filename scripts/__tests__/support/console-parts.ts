/** How the two workflows with the Console's browser tests share them out (docs/ci.md): what measures a page runs alone, and no test is left out. */
import { expect } from 'bun:test'

/** `parts`: of the matrix. `run`: what a job does with its own, in `$PART`. */
export function expectAllConsoleTests(parts: ReadonlyArray<number | string>, run: string): void {
  const speed = parts.filter((part) => String(part).startsWith('speed-'))
  const others = parts.filter((part) => !speed.includes(part))
  expect(parts).toEqual([...others.map((_, at) => at + 1), ...speed.map((_, at) => `speed-${at + 1}`)])
  const [first, ofSpeed, ofOthers, ...rest] = run.trim().split('\n').map((line) => line.trim())
  expect([first, ...rest]).toEqual(['case "$PART" in', 'esac'])
  // one pattern in both, so a test is in one of them and never in both
  expect(ofSpeed).toMatch(/^speed-\*\) .* test:e2e .*--grep=@speed --workers=1 /)
  expect(ofSpeed).toEndWith(` --shard="\${PART#speed-}/${speed.length}" ;;`)
  expect(ofOthers).toMatch(/^\*\) .* test:e2e .*--grep-invert=@speed /)
  expect(ofOthers).toEndWith(` --shard="$PART/${others.length}" ;;`)
}
