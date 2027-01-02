/**
 * No regular expression stops a program (#1865, #1979). platform-api and the Runtime answer everybody in one thread, and the engine tries
 * every way in which an expression can divide a text: one with two runs of the same signs behind each other (`\s+(.*?)\s*$` on a heading,
 * `-{2,}.*-{2,}` on a line of an email) took 23 seconds for a line of 3,000 dashes that anybody could send, and ten times the dashes a
 * thousand times as long. In a page of the web app or of the Console it stops the browser of whoever reads such an answer. Each expression
 * that the four apps and the packages they use are written with is tried here on 600 signs of what it asks for.
 *
 * When this fails: let the second run begin where the first one cannot stop (`\s+(?!\s)`), put a mark that is asked for between them, or
 * give them an end (`{1,200}`). `packages/spec-model/src/text-ends.ts` has readers of code marks, links, comments and fences that look at
 * each sign once, and says more. An expression that is only twice as slow for a text of twice the size is not found here, and still
 * takes minutes for a document of 500 KB: `packages/spec-model/src/__tests__/slow-texts.test.ts` looks for those in the readers of documents,
 * and the tests of the same name in the packages of the Runtime (`packages/agent-spec/src/testing/slow-texts.ts`) in its readers.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

setDefaultTimeout(180_000)

const ROOT = join(import.meta.dir, '../..')
const NOT_THE_APP = /(?:^|\/)(?:__tests__|test|tests|bench|node_modules|dist|e2e)(?:\/|$)|\.test\.tsx?$|\.d\.ts$|\.generated\.ts$|\/skills\/rubric-checks\.ts$/

const APPS = ['apps/platform-api', 'apps/agent-runtime', 'apps/web', 'apps/agent-console'] as const

/** The app and every package of this repository that it needs, whether it says so or one of them does. */
function foldersOf(app: (typeof APPS)[number]): string[] {
  const found = new Set<string>([app])
  for (const folder of found) {
    const { dependencies = {} } = JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }
    for (const name of Object.keys(dependencies)) {
      const own = `packages/${name.replace('@nexgile/', '')}`
      if (name.startsWith('@nexgile/') && existsSync(join(ROOT, own, 'package.json'))) found.add(own)
    }
  }
  return [...found]
}

/** The expressions written as `/…/` in these folders, and a file of each. */
function expressionsIn(folders: readonly string[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const folder of folders) {
    for (const name of readdirSync(join(ROOT, folder, 'src'), { recursive: true }) as string[]) {
      const file = `${folder}/src/${name}`
      if (!/\.tsx?$/.test(name) || NOT_THE_APP.test(file)) continue
      const visit = (node: ts.Node): void => {
        if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
          const { text } = node as ts.RegularExpressionLiteral
          // with one run alone each sign looks at the others at most once
          if ((text.match(/[*+]|,\}/g)?.length ?? 0) > 1) found.set(text, file)
        }
        ts.forEachChild(node, visit)
      }
      visit(ts.createSourceFile(file, readFileSync(join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, false))
    }
  }
  return found
}

/** The words and signs that an expression itself asks for. */
function wordsOf(source: string): string[] {
  const plain = source.replace(/\(\?<?[=!:]|\(\?<\w+>/g, '(').replace(/\\p\{[^}]*\}|\\[bBdDwWsS]/g, ' ').replace(/\\(.)/g, '$1')
  return [...new Set(plain.split(/[()|?*+^$]|\[[^\]]*\]|\{\d+,?\d*\}/).filter((w) => w.trim() !== '' && w.length < 30))].slice(0, 10)
}

/** GitHub's computers with Windows and macOS take twice as long for the same. What is really slow takes a hundred times of it. */
const TOO_LONG_MS = process.platform === 'linux' ? 8 : 16

/** The text on which an expression takes more than its time, and how long. Null: it is quick on all of them. */
function slowOn(literal: string): { ms: number; size: number; before: string; sign: string } | null {
  const end = literal.lastIndexOf('/')
  const expression = new RegExp(literal.slice(1, end), literal.slice(end + 1).replace('y', ''))
  const words = wordsOf(expression.source)
  const time = (text: string): number => {
    const from = performance.now()
    if (expression.global) text.replace(expression, '')
    else expression.test(text)
    return performance.now() - from
  }
  for (const before of ['', 'a', '# ', '- ', ...words]) {
    for (const sign of [' ', '\t', 'a', 'A', '0', '-', '*', '`', '"', '#', '.', '\n', ...words]) {
      for (const after of ['x', '\u2028x']) {
        // a short one first: the worst ones would not come back from the longer one
        for (const size of [120, 600]) {
          const text = before + sign.repeat(Math.ceil(size / sign.length)).slice(0, size) + after
          let ms = time(text)
          // the fastest of twelve: beside other programs three in a row can take twice their time, and twelve in a row four times of it, so there are
          // twelve more after a moment, and once more. One that is slow for certain is not asked again
          for (let more = 1; more < 36 && ms >= TOO_LONG_MS && ms < TOO_LONG_MS * 20; more++) {
            if (more % 12 === 0) Bun.sleepSync(500)
            ms = Math.min(ms, time(text))
          }
          // of 600: 360,000 looks where each sign looks at all others, 216 million where each pair of them does
          if (ms >= TOO_LONG_MS) return { ms, size, before, sign }
        }
      }
    }
  }
  return null
}

describe('the expressions of the apps', () => {
  test('such an expression is found', () => {
    expect(slowOn(String.raw`/^#[ \t]+(.*?)[ \t]*#*[ \t]*$/`)).not.toBeNull()
    expect(slowOn(String.raw`/^-{2,}.*-{2,}\s*$/`)).not.toBeNull()
    expect(slowOn(String.raw`/^#[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*#*[ \t]*$/`)).toBeNull()
  })

  /** What is looked at already for an app before: the packages that several of them use are tried once. */
  const seen = new Set<string>()
  test.each([['apps/platform-api', 2_000], ['apps/agent-runtime', 300], ['apps/web', 200], ['apps/agent-console', 30]] as const)('of %s: none takes longer than a moment on 600 signs', (app, atLeast) => {
    const folders = foldersOf(app).filter((folder) => !seen.has(folder))
    for (const folder of folders) seen.add(folder)
    expect(folders).toContain(app)
    const expressions = expressionsIn(folders)
    expect(expressions.size).toBeGreaterThan(atLeast)
    const slow = [...expressions].flatMap(([literal, file]) => {
      const found = slowOn(literal)
      return found ? [`${file}: ${Math.round(found.ms)} ms for ${JSON.stringify(found.before)} and ${found.size} signs of ${JSON.stringify(found.sign)}: ${literal.slice(0, 120)}`] : []
    })
    expect(slow).toEqual([])
  })
})
