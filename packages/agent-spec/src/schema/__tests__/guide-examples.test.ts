/**
 * An example in docs/agents that names its file, such as "# agents/analyst.yaml", has only fields that this file can have, each with a value of its
 * kind (FIN-4, #2090). A page shows the lines that it is about, so a field may be missing. package-format.md is held to more, in page.test.ts.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { PACKAGE_PARTS, partOfPath, pathText, readPart } from '../index.ts'

const DOCS = join(import.meta.dir, '../../../../../docs/agents')

/** The pieces of the YAML blocks of a page, each with the file that its first line names. A package can stand before the path: "credit-check/workflows/…". */
const piecesOf = (text: string) => [...text.matchAll(/^( *)```ya?ml[^\n]*\n([\s\S]*?)^ *```/gm)].flatMap(([, indent, body]) =>
  body!.split('\n').map((line) => line.slice(indent!.length)).join('\n').split(/^(?=# )/m).flatMap((piece) => {
    const path = /^# (\S+\.yaml)/.exec(piece)?.[1]
    const found = path === undefined ? null : partOfPath(path) ?? partOfPath(path.split('/').slice(1).join('/'))
    return found && path !== undefined ? [{ path, part: found.part, piece }] : []
  }))

const pages = readdirSync(DOCS).filter((name) => name.endsWith('.md') && name !== 'package-format.md')
  .map((name) => ({ name, pieces: piecesOf(readFileSync(join(DOCS, name), 'utf8')) })).filter(({ pieces }) => pieces.length > 0)

test('the examples are found', () => {
  expect(pages.flatMap(({ pieces }) => pieces).length).toBeGreaterThan(25)
})

test.each(pages)('$name: every example with a file has only what the file can have', ({ pieces }) => {
  const wrong = pieces.flatMap(({ path, part, piece }) => {
    const value: unknown = parse(piece)
    // some steps of a workflow, without the word above them
    const result = readPart(PACKAGE_PARTS[part].schema, part === 'workflows' && Array.isArray(value) ? { steps: value } : value)
    // "sha256:a8c7…" and `{ … }` stand for the rest
    return result.ok ? [] : result.problems.filter(({ code, path: at }) => code !== 'missing' && !(code === 'wrong_value' && at.includes('digest')) && !at.includes('…')).map((problem) => `${path}: ${pathText(problem.path)} ${problem.message}`)
  })
  expect(wrong).toEqual([])
})
