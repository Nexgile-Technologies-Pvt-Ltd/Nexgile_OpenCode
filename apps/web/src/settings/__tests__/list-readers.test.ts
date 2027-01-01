/**
 * What is read for `usePagedList` and `usePages` is stored by them, and only the answer to what is chosen now (#2490). A reader that stores a
 * part of it by itself (`setCounts(page.counts)`) takes every answer, also the one for the filter of before when that comes last: the cost
 * report showed 0 dollars for this month that way. `useSaidBeside` gives what an answer says beside its rows.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import { Glob } from 'bun'
import ts from 'typescript'

// it reads every file of the web app, which takes longer than Bun's 5 s on a busy computer
setDefaultTimeout(60_000)

const SRC = join(import.meta.dir, '../..')

/** Here every answer may be stored, whichever comes last. */
const SAME_FOR_EVERY_CHOICE: Record<string, string> = {
  'groups/GroupCard.tsx': 'the group itself: each page of its people says the same',
  'groups/GroupsPage.tsx': 'the number of all groups, taken only from the list without words',
  'settings/AiSettingsOrgPage.tsx': 'the number of keys that is allowed in the organisation',
  'specs/config-tables/FlagList.tsx': 'the counts of the whole plan, whatever is chosen',
  'specs/config-tables/JobList.tsx': 'the plan of all jobs, whatever is chosen',
}

function storedByTheReader(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const isReader = (node: ts.Node | undefined): node is ts.FunctionExpression | ts.ArrowFunction => node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
  const setters = new Set<string>(), readers = new Map<string, ts.Node>(), found: string[] = []
  const everyNode = (node: ts.Node, look: (node: ts.Node) => void): void => { look(node); ts.forEachChild(node, (next) => everyNode(next, look)) }
  everyNode(source, (node) => {
    if (!ts.isVariableDeclaration(node) || !node.initializer) return
    const made = ts.isCallExpression(node.initializer) ? node.initializer : null
    const second = ts.isArrayBindingPattern(node.name) ? node.name.elements[1] : undefined
    if (made && /useState$/.test(made.expression.getText()) && second && ts.isBindingElement(second)) setters.add(second.name.getText())
    const reader = made && /useCallback$/.test(made.expression.getText()) ? made.arguments[0] : node.initializer
    if (isReader(reader)) readers.set(node.name.getText(), reader)
  })
  everyNode(source, (node) => {
    if (!ts.isCallExpression(node) || !/^(usePagedList|usePages)$/.test(node.expression.getText())) return
    const inObjects = node.arguments.flatMap((one) => (ts.isObjectLiteralExpression(one) ? one.properties.filter(ts.isPropertyAssignment).map((property) => property.initializer) : []))
    for (const given of [...node.arguments, ...inObjects]) {
      const reader = isReader(given) ? given : readers.get(given.getText())
      if (reader) everyNode(reader, (step) => {
        const stores = ts.isCallExpression(step) ? setters.has(step.expression.getText()) || /^on[A-Z]\w*$/.test(step.expression.getText())
          : ts.isBinaryExpression(step) && step.operatorToken.kind === ts.SyntaxKind.EqualsToken && /\.current$/.test(step.left.getText())
        if (stores) found.push(`${file}: ${step.getText()}`)
      })
    }
  })
  return found
}

test('it sees a setter, a handler and a ref in a reader, given in place or by its name', () => {
  const start = 'const [total, setTotal] = useState(0)\n'
  expect(storedByTheReader('a.tsx', `${start}usePagedList(key, async (cursor) => { const page = await read(cursor); setTotal(page.total); return page })`)).toEqual(['a.tsx: setTotal(page.total)'])
  expect(storedByTheReader('a.ts', 'const fetch = useCallback(async () => { const page = await read(); last.current = page; onRead(page); return page }, [])\nusePages({ key, readPage: fetch, onNewer })')).toEqual(['a.ts: last.current = page', 'a.ts: onRead(page)'])
  expect(storedByTheReader('a.ts', `${start}usePagedList(key, (cursor) => read(cursor))\nconst press = async () => setTotal(await count())`)).toEqual([])
})

test('no reader of a list stores a part of the answer by itself', async () => {
  const found: string[] = []
  for await (const path of new Glob('**/*.{ts,tsx}').scan({ cwd: SRC })) {
    const file = path.replaceAll('\\', '/')
    if (file.includes('__tests__')) continue
    const text = await Bun.file(join(SRC, path)).text()
    if (/\buse(PagedList|Pages)[<(]/.test(text)) found.push(...storedByTheReader(file, text))
  }
  // A reader that has to: say in the list above why an older answer does no harm there
  expect(found.filter((one) => !(one.split(':')[0]! in SAME_FOR_EVERY_CHOICE))).toEqual([])
  expect(Object.keys(SAME_FOR_EVERY_CHOICE).filter((file) => !found.some((one) => one.startsWith(`${file}:`)))).toEqual([])
})
