/**
 * Test files shared out over the jobs of GitHub so that each has about as long to do (docs/ci.md). Used by the server's
 * tests (scripts/run-platform-integration-tests.ts) and by the browser tests (apps/web/e2e/scripts/stack-part.ts).
 */

/** `2/6` as numbers, or null for anything that is no part of a whole. */
export function readPart(text: string | undefined): { part: number; parts: number } | null {
  const found = /^([1-9]\d?)\/([1-9]\d?)$/.exec(text ?? '')
  if (!found) return null
  const [part, parts] = [Number(found[1]), Number(found[2])]
  return part <= parts ? { part, parts } : null
}

/**
 * The files of one part, in their order. The longest file goes first, each to the part with the least to do, so that two
 * long ones are not in one job (which then ran out of its time) and neighbours are in different ones. Every job works
 * this out for itself, so the same files must give the same parts everywhere: files that take as long go by their name.
 */
export function evenPart(files: string[], { part, parts }: { part: number; parts: number }, seconds: (file: string) => number): string[] {
  const all = Array.from({ length: parts }, () => ({ files: new Set<string>(), seconds: 0 }))
  for (const file of [...files].sort((a, b) => seconds(b) - seconds(a) || (a < b ? -1 : 1))) {
    const least = all.reduce((a, b) => (b.seconds < a.seconds ? b : a))
    least.files.add(file)
    least.seconds += seconds(file)
  }
  return files.filter((file) => all[part - 1]!.files.has(file))
}
