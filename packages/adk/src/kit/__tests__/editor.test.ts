/**
 * What an editor shows (ADK-1). An editor asks the language service of TypeScript. This test asks it the same questions, at the places
 * where a project uses the kit: pointing at a function shows its sentence and its example, and completion offers the fields of a value
 * and the kinds of a field. ./examples.test.ts checks that each example is right; this one checks that it arrives.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import * as kit from '../index.ts'

const PACKAGE = resolve(import.meta.dir, '../../..')
const path = (file: string) => join(PACKAGE, file)
const DOC = path('src/kit/__tests__/doc-examples.ts')
const EXPRESSIONS = path('src/kit/__tests__/expression-examples.ts')
const FIRST = path('examples/first-agent/src/index.ts')
const NEXT = path('examples/first-agent/src/next-step.ts')

const texts = new Map<string, string>()
const textOf = (file: string) => texts.get(file) ?? (texts.set(file, readFileSync(file, 'utf8')), texts.get(file)!)
const config = ts.getParsedCommandLineOfConfigFile(path('tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined })!
const service = ts.createLanguageService({
  getScriptFileNames: () => [DOC, EXPRESSIONS, FIRST, NEXT],
  getScriptVersion: () => '1',
  getScriptSnapshot: (file) => (ts.sys.fileExists(file) ? ts.ScriptSnapshot.fromString(textOf(file)) : undefined),
  getCurrentDirectory: () => PACKAGE,
  getCompilationSettings: () => config.options,
  getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
  fileExists: ts.sys.fileExists,
  readFile: ts.sys.readFile,
  readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists,
  getDirectories: ts.sys.getDirectories,
})

/** What the editor shows when one points at this place: the head, the sentence, and the examples. */
function shownAt(file: string, at: number) {
  const info = service.getQuickInfoAtPosition(file, at)
  if (!info) return null
  return {
    head: ts.displayPartsToString(info.displayParts),
    sentence: ts.displayPartsToString(info.documentation),
    examples: (info.tags ?? []).filter((tag) => tag.name === 'example').map((tag) => ts.displayPartsToString(tag.text)),
  }
}

/** The first place in the code of a file (not in a comment) where the pattern stands, as what the editor shows there. */
function shownWhere(file: string, pattern: RegExp, skip = 0) {
  for (const match of textOf(file).matchAll(pattern)) {
    const shown = shownAt(file, match.index + skip)
    if (shown && shown.sentence !== '') return shown
  }
  return null
}

/** What completion offers at the end of these words. */
function offeredAfter(file: string, words: string, back = 0): string[] {
  const at = textOf(file).indexOf(words)
  if (at < 0) throw new Error(`"${words}" is not in ${file}.`)
  return (service.getCompletionsAtPosition(file, at + words.length - back, {})?.entries ?? []).map((entry) => entry.name)
}

describe('what the editor shows', () => {
  test('the language service reads the files of the projects, and finds no mistake in them', () => {
    for (const file of [DOC, EXPRESSIONS, FIRST, NEXT]) expect([file, service.getSyntacticDiagnostics(file).length, service.getSemanticDiagnostics(file).map((found) => ts.flattenDiagnosticMessageText(found.messageText, '\n'))]).toEqual([file, 0, []])
  }, 60_000)

  const functions = Object.entries(kit).filter(([, value]) => typeof value === 'function').map(([name]) => name).sort()

  test('the kit has its functions', () => {
    expect(functions.length).toBeGreaterThanOrEqual(39)
  })

  for (const name of functions) {
    test(`pointing at ${name} in a project shows its sentence and its example`, () => {
      // a call, "new" or "instanceof" of it; a method of the same name, such as w.read(), is another thing
      const shown = shownWhere(DOC, new RegExp(`(?<![.\\w])${name}(?=\\(|\\b(?<=(?:new|instanceof) ${name}))`, 'g'))
      expect([name, shown === null]).toEqual([name, false])
      expect(shown!.sentence.length).toBeGreaterThan(5)
      expect(shown!.examples.length).toBeGreaterThanOrEqual(1)
      expect(shown!.examples.join('\n')).toContain(name)
    })
  }

  // the kinds of step: the methods of the builder that the examples call as w.<name>() or b.<name>()
  const steps = [...new Set([...textOf(DOC).matchAll(/\b[wb]\.([a-zA-Z]+)\(/g)].map((match) => match[1]!))].sort()

  test('the examples use each of the twenty-three kinds of step', () => {
    const declared = [...textOf(path('src/kit/workflow.ts')).matchAll(/^export const STEP_KINDS = \[(.+)\] as const$/gm)].flatMap((match) => match[1]!.split(',').map((word) => word.trim().replaceAll("'", '')))
    if (declared.length > 0) expect(steps).toEqual(expect.arrayContaining(declared))
    expect(steps.length).toBe(23)
  })

  for (const name of steps) {
    test(`pointing at the step ${name}() shows its sentence and its example`, () => {
      const shown = shownWhere(DOC, new RegExp(`(?<=\\b[wb]\\.)${name}(?=\\()`, 'g'))
      expect([name, shown === null]).toEqual([name, false])
      expect(shown!.head).toContain(`.${name}`)
      expect(shown!.sentence.length).toBeGreaterThan(10)
      expect(shown!.examples.join('\n')).toContain(`.${name}(`)
    })
  }

  // the methods of an expression: one line of the file of the examples for each
  const methods = [...textOf(EXPRESSIONS).matchAll(/^  \['([A-Za-z]+)\.([A-Za-z0-9]+)', \(input\) => (.+)\],$/gm)].map((match) => ({ of: match[1]!, method: match[2]!, code: match[3]!, at: match.index + match[0].indexOf(match[3]!) }))

  test('the file of the examples has a line for each of the 96 methods of an expression', () => {
    expect(methods.length).toBe(96)
  })

  for (const { of, method, code, at } of methods) {
    test(`pointing at ${of}.${method}() shows what it writes: ${code}`, () => {
      const shown = shownAt(EXPRESSIONS, at + code.lastIndexOf(`.${method}(`) + 1)
      expect([method, shown === null]).toEqual([method, false])
      expect(shown!.head).toMatch(new RegExp(`\\.${method}[(<]`))
      expect(shown!.sentence.length).toBeGreaterThan(5)
      // the example of the comment is this code, and after "//" the text that it writes into the package
      expect(shown!.examples).toHaveLength(1)
      expect(shown!.examples[0]).toStartWith(`${code} // `)
    })
  }

  test('completion offers the fields of the input, of what a step found, and the methods of a value', () => {
    expect(offeredAfter(FIRST, 'orderId: w.input.').sort()).toEqual(['orderId', 'question'])
    expect(offeredAfter(NEXT, 'found.output.').sort()).toEqual(['city', 'orderId', 'status'])
    expect(offeredAfter(NEXT, 'found.output.status.')).toEqual(expect.arrayContaining(['is', 'isNot', 'oneOf', 'contains', 'startsWith']))
    // a text has no "above": the editor does not offer it, and the compiler refuses it
    expect(offeredAfter(NEXT, 'found.output.status.')).not.toContain('above')
    expect(offeredAfter(NEXT, 'w.').sort()).toEqual(expect.arrayContaining(['agent', 'choose', 'end', 'read']))
  })

  test('completion offers the kinds of a field inside the quotes, and the words of an entry that are not written yet', () => {
    const kinds = /export type Word = (.+)/.exec(textOf(path('src/kit/data.ts')))![1]!.split('|').map((word) => word.trim().replaceAll("'", ''))
    expect(offeredAfter(FIRST, "fields: { orderId: 'text'", 1)).toEqual(expect.arrayContaining(kinds))
    // inside the description of an agent: the words that are not written yet
    const open = offeredAfter(FIRST, "export const orderHelper = agent('order-helper', {\n  ", 0)
    expect(open).toEqual(expect.arrayContaining(['title', 'description', 'knows', 'skills', 'maxToolCalls', 'timeout']))
    expect(open).not.toContain('budget')
  })
})
