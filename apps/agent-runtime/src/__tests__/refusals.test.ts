/**
 * Whoever is refused reads why (#2215). Of "conflict", "too many", "gone" and "unavailable" a page knows nothing but the kind: its general sentence for them, such as
 * "Somebody else was faster, or it is over already", is a guess, and with "unavailable" it says that the Runtime itself is away, and waits until it is back. So each of these
 * answers names a `reason`. For a reason that it knows, a page has words of its own; for any other, the Console shows the sentence of the answer itself
 * (`apps/agent-console/src/ui/ErrorNotice.tsx`), which is therefore one for people.
 *
 * When this fails: give the answer a `reason` in its third argument. Without one stays only what stands below: the Runtime or its storage is away, or no person asks.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '..')
const GUESSED = ['conflict', 'too_many', 'gone', 'unavailable']
const WITHOUT: Readonly<Record<string, string>> = {
  'http/errors.ts': 'the database or the object store is away: the page waits for the Runtime',
  'grpc/who.ts': 'another agent asks, by gRPC',
  'routes/channels.ts': 'a chat program asks, and sends it again',
  'routes/door.ts': 'the Runtime ends, and a program asks',
  'routes/programs.ts': 'a program follows the events',
  'routes/ready-code.ts': 'the Runtime ends, and a program asks',
  'routes/run-picture.ts': 'the object store is away: the page waits for the Runtime',
  'routes/starts.ts': 'another system sends an event, and sends it again',
  'routes/worker.ts': 'the Runtime ends, and a worker asks',
}

interface Refusal {
  file: string
  line: number
  message: string
  hasReason: boolean
}

/** Each place that refuses with one of these codes, written out there. */
function refusalsIn(file: string, text: string): Refusal[] {
  const found: Refusal[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && node.expression.getText(source) === 'HttpError') {
      const [code, message, more] = node.arguments ?? []
      if (code && ts.isStringLiteral(code) && GUESSED.includes(code.text)) {
        const hasReason = !!more && (!ts.isObjectLiteralExpression(more) || more.properties.some((one) => ts.isSpreadAssignment(one) || one.name.getText(source) === 'reason'))
        found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, message: message?.getText(source) ?? '', hasReason })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

test('each answer whose general sentence would be a guess names its reason', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.ts') && !file.includes('__tests__'))
  const all = files.flatMap((file) => {
    const text = readFileSync(join(SRC, file), 'utf8')
    return text.includes('new HttpError(') ? refusalsIn(file, text) : []
  })
  expect(all.length).toBeGreaterThan(150)
  const without = all.filter(({ hasReason }) => !hasReason)
  expect(without.filter(({ file }) => !Object.hasOwn(WITHOUT, file)).map(({ file, line, message }) => `${file}:${line} ${message}`)).toEqual([])
  // nothing stays in the list that needs no exception any more
  expect(Object.keys(WITHOUT).filter((file) => !without.some((one) => one.file === file))).toEqual([])
})

test('an answer without one is found', () => {
  const text = `throw new HttpError('conflict', 'No.'); throw new HttpError('conflict', 'No.', { headers }); throw new HttpError('conflict', 'No.', { reason }); throw new HttpError('conflict', 'No.', { ...why }); throw new HttpError('not_found', 'No.')`
  expect(refusalsIn('a.ts', text).map(({ hasReason }) => hasReason)).toEqual([false, false, true, true])
})
