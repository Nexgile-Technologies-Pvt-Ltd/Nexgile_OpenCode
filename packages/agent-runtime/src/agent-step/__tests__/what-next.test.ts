import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import ts from 'typescript'
import { NOBODY_ANSWERED, REFUSALS } from '../../contracts/index.ts'
import { afterFailure, afterRefusal, type Way, wayOf } from '../what-next.ts'

const SOURCE = join(import.meta.dir, '../..')
/** Folders and files of the connectors whose words only people read: the tests of a connection, the files that somebody hands in by a link, and the index of the company. */
const FOR_PEOPLE = /(?:^|\/)(?:__tests__|testing|document-systems|linked|company-index)\/|(?:^|\/)test(?:-with|-over-http)?\.ts$/

const isText = (node: ts.Node | undefined): node is ts.StringLiteralLike => node !== undefined && ts.isStringLiteralLike(node)
const isWords = (node: ts.Node | undefined): boolean => node !== undefined && ((isText(node) && node.text.includes(' ')) || ts.isTemplateExpression(node) || (ts.isConditionalExpression(node) && isWords(node.whenTrue) && isWords(node.whenFalse)))
const textsOf = (node: ts.Node): string[] => (isText(node) ? [node.text] : ts.isConditionalExpression(node) ? [node.whenTrue, node.whenFalse].flatMap(textsOf) : [])

/** Each code that stands in front of its words: `new CallFailure('refused', 'not_found', …)`, `refused('bad_input', '…')`, and their like. */
function codesIn(text: string, file: string): string[] {
  const found: string[] = []
  const walk = (node: ts.Node): void => {
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.arguments) {
      const [name, args] = [node.expression.getText(), node.arguments]
      if (/^(?:CallFailure|SqlFailure)$/.test(name)) found.push(...(args[1] ? textsOf(args[1]) : []))
      else if (/^(?:refused|refuse|failed|failure|notSent|unusable|no|broken)$/i.test(name)) args.forEach((one, at) => isWords(args[at + 1]) && found.push(...textsOf(one)))
    }
    ts.forEachChild(node, walk)
  }
  walk(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return found.filter((code) => /^[a-z]+(?:_[a-z]+)*$/.test(code))
}

describe('what an agent can do after a call that did not go through', () => {
  test('somebody has thought about each code that a connector can give', async () => {
    const files = [...new Glob('connectors/**/*.ts').scanSync(SOURCE)].map((file) => file.replaceAll('\\', '/')).filter((file) => !FOR_PEOPLE.test(file))
    const missing = new Map<string, string>()
    const all = new Set<string>()
    for (const file of files) {
      for (const code of codesIn(readFileSync(join(SOURCE, file), 'utf8'), file)) {
        all.add(code)
        if (wayOf(code) === undefined) missing.set(code, file)
      }
    }
    expect(all.size).toBeGreaterThan(120)
    // a code stands in `what-next.ts`, in the list of what an agent can do about it
    expect(Object.fromEntries(missing)).toEqual({})
  })

  test('a code that nobody knows, such as one of a function of the customer, is told with its words', () => {
    for (const code of ['credit_blocked', 'constructor', 'toString', '']) {
      expect(afterFailure(code, 'read')).toEqual({ says: expect.stringContaining('If these words are about what you sent'), hasWords: true })
    }
  })

  const ALL: ReadonlyArray<readonly [string, Way, boolean]> = [
    ['bad_input', 'input', true], ['too_many_rows', 'less', true], ['not_found', 'absent', true], ['server_error', 'once_more', true], ['day_used_up', 'not_now', true], ['in_use', 'in_use', true],
    ['system_away', 'silent', false], ['read_only', 'closed', true], ['bad_secret', 'repair', false], ['server_refused', 'look', true], ['merged_into', 'merged', true],
  ]
  test.each(ALL)('%s is %s', (code, way, hasWords) => {
    expect([wayOf(code), afterFailure(code, 'read').hasWords]).toEqual([way, hasWords])
  })

  test('each of them says something else, and none asks for a thing that an agent does not have', () => {
    const says = ALL.flatMap(([code]) => [afterFailure(code, 'read').says, afterFailure(code, 'action').says])
    // what is not there is not there, whether it was to be read or changed
    expect(new Set(says).size).toBe(21)
    for (const one of says) expect(one).not.toMatch(/setting|administrator|operator|Console|package|Runtime/)
  })

  test('a read that failed is never told as an empty one, and an action never as done', () => {
    for (const [code] of ALL.filter(([code]) => code !== 'not_found')) {
      expect(afterFailure(code, 'read').says).toContain('Do not say that there is nothing')
      expect(afterFailure(code, 'action').says).toContain('It is not done.')
    }
    // only when the system has looked and has nothing, an agent may say so
    expect(afterFailure('not_found', 'read').says).toContain('you may say that it was not found there')
  })

  test('where nobody answers, an agent reads no name of a machine', () => {
    for (const code of NOBODY_ANSWERED) expect([code, wayOf(code)]).toEqual([code, 'silent'])
  })

  test('an action that was sent, and of which the look afterwards shows nothing, may be sent once more', () => {
    expect(afterFailure('not_there', 'action').says).toContain('once more')
    expect(afterFailure('not_there', 'read').says).toContain('does not have what you named')
  })

  test('no refusal of the gateway invites an agent to go around it', () => {
    for (const code of Object.keys(REFUSALS)) expect(afterRefusal(code) ?? '').not.toMatch(/another (?:tool|way) (?:can|may)|try (?:again|it)/)
    expect(afterRefusal('content')).toContain('Never write it in another form to get it through.')
    expect(afterRefusal('not_allowed')).toContain('Do not get the same done in another way.')
    expect([afterRefusal('approval_refused'), afterRefusal('bad_query'), afterRefusal('constructor')]).toEqual([undefined, undefined, undefined])
  })
})
