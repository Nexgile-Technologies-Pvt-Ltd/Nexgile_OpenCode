/** On this branch only: writes `globalThis.__t?.(n)` before each statement of the Runtime, so that a run says at which line it stands still. */
import { readFileSync, writeFileSync } from 'node:fs'
import ts from 'typescript'

const files = ['apps/agent-runtime', 'packages/agent-runtime', 'packages/db', 'packages/protect', 'packages/file-readers'].flatMap((folder) => [...new Bun.Glob(`${folder}/src/**/*.ts`).scanSync('.')]).map((file) => file.replaceAll('\\', '/')).filter((file) => !/__tests__|\.test\.|\.integration\.|\.d\.ts|\/child|testing/.test(file)).sort()
const places: string[] = []
for (const file of files) {
  const text = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true)
  const at: Array<[number, number]> = []
  const visit = (node: ts.Node): void => {
    if (ts.isBlock(node)) {
      for (const one of node.statements) {
        if (ts.isFunctionDeclaration(one) || ts.isInterfaceDeclaration(one) || ts.isTypeAliasDeclaration(one)) continue
        const start = one.getStart(source)
        places.push(`${file}:${source.getLineAndCharacterOfPosition(start).line + 1}`)
        at.push([start, places.length - 1])
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  let made = text
  for (const [start, number] of at.sort((a, b) => b[0] - a[0])) made = `${made.slice(0, start)};(globalThis as any).__t?.(${number});${made.slice(start)}`
  if (at.length > 0) writeFileSync(file, made)
}
writeFileSync('infra/dev/probe-places.json', JSON.stringify(places))
console.log(`${files.length} files, ${places.length} places`)
