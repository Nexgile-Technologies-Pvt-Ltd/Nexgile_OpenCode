/** MCH-11 (#2336): a question at the console ends, also where nobody can answer it. On the first real Windows `pair` without `--yes` waited there for ever. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const PROGRAM = `import { saysWord } from ${JSON.stringify(join(import.meta.dir, '../src/question.ts'))}
const yes = await saysWord('yes', Number(process.env.WITHIN))
process.exitCode = yes ? 0 : 1`

/** Runs the question with this input; null: nobody closes it. */
async function asked(typed: string | null | 'nothing', within = 60_000): Promise<{ code: number; text: string; ms: number }> {
  const began = performance.now()
  const child = Bun.spawn([process.execPath, '-e', PROGRAM], { env: { ...process.env, WITHIN: String(within) }, stdin: typed === 'nothing' ? 'ignore' : 'pipe', stdout: 'pipe', stderr: 'inherit', timeout: 8_000, windowsHide: true })
  if (child.stdin && typeof typed === 'string') {
    child.stdin.write(typed)
    await child.stdin.end()
  }
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return { code, text: text.replaceAll('\r', ''), ms: performance.now() - began }
}

const NOBODY = 'Nothing was changed, because nobody answered. A script says yes with: --yes\n'

test.each(['yes\n', ' YES \r\n', 'yes'])('%j goes on', async (typed) => {
  expect(await asked(typed)).toMatchObject({ code: 0, text: 'Type "yes" to go on: ' })
}, 30_000)

test.each(['no\n', '\n', 'yes please\n', 'y\nyes\n'])('%j changes nothing', async (typed) => {
  const { code, text } = await asked(typed)
  expect([code, text]).toEqual([1, 'Type "yes" to go on: Nothing was changed.\n'])
}, 30_000)

test('no input at all, and one that ends without a word: nothing is changed, at once', async () => {
  for (const typed of ['nothing', ''] as const) {
    const { code, text, ms } = await asked(typed)
    expect([typed, code, text]).toEqual([typed, 1, expect.stringContaining(NOBODY)])
    expect(ms).toBeLessThan(15_000)
  }
}, 45_000)

test('an input that stays open and says nothing: nothing is changed after the time for an answer, and the program ends', async () => {
  const { code, text } = await asked(null, 500)
  expect([code, text]).toEqual([1, expect.stringContaining(NOBODY)])
}, 30_000)
