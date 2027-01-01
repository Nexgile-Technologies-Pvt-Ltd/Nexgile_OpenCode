/** Whoever lets the Runtime ask something new gives the question its words in both languages, in `@nexgile/agent-spec/own-questions`: nobody reads plain English there. */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '../..')
/** Those whose title and text are the ones of the package, by their files. */
const OF_PACKAGE: Readonly<Record<string, string>> = {
  'agent-step/own-tools.ts': 'title: rule.title',
  'interpreter/kinds.ts': 'title: step.title',
  // the text is one of the Runtime, and the title the one of the step
  'interpreter/plans.ts': 'title: step.title',
}
/** What stands between the brackets that open at `at`. */
function callAt(code: string, at: number): string {
  let depth = 0
  for (let i = code.indexOf('(', at); i < code.length; i++) {
    if (code[i] === '(') depth++
    if (code[i] === ')' && --depth === 0) return code.slice(at, i + 1)
  }
  return code.slice(at)
}

test('each question of the Runtime has its words from the place where both languages stand', async () => {
  const found: Array<[string, string]> = []
  for (const file of new Bun.Glob('**/*.ts').scanSync(SRC)) {
    const name = file.replaceAll('\\', '/')
    if (name.includes('__tests__/') || name.includes('testing/')) continue
    const code = await Bun.file(join(SRC, name)).text()
    for (const { index } of code.matchAll(/\bquestions\.ask\(\{/g)) {
      const call = callAt(code, index)
      // the facts of a knowledge base are asked by another part with the same name
      if (call.includes('requestKey')) found.push([name, call])
    }
  }
  expect(found.length).toBeGreaterThan(10)
  const plain = found.filter(([name, call]) => (Object.hasOwn(OF_PACKAGE, name) ? !call.includes(OF_PACKAGE[name]!) : /\btitle: [`'"]/.test(call.split('form:')[0]!) || !/askedAbout\(|questionAbout\(|questionFor\(/.test(call)))
  expect(plain.map(([name, call]) => `${name}: ${call.slice(0, 200)}`)).toEqual([])
  // no field has a name out of the code, or a title that stands only in English
  for (const [name, call] of found) for (const [, properties] of call.matchAll(/properties: (\{.*\}), required/g)) expect([name, properties]).toEqual([name, expect.not.stringMatching(/title: ['"`]/)])
})
