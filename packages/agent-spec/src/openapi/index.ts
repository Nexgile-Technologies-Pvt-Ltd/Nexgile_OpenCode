/**
 * Whether a text is an OpenAPI document (docs/agents/package-format.md, "What the text holds"): the form of every object in 3.0, 3.1 and 3.2, and what the
 * standard asks for beside it (`check.ts`).
 *
 * Pure, and small enough for a page of a browser: the published schemas are 400 KB. `openapi.test.ts` compares both.
 */
import { parseDocument } from 'yaml'
import { startOf } from '../cut/index.ts'
import { Check, Enough, isGroup, type Json, kindOf, MOST_PROBLEMS, own } from './check.ts'
import type { Version } from './shapes.ts'
import { nameTwice } from './single-texts.ts'

/** Reading YAML takes a second for a million of them. JSON is quick, and the description of a large program, such as that of our own, has more than five million. */
const MOST_CHARACTERS = { yaml: 500_000, json: 10_000_000 }
const VERSION = /^(3\.[012])\.\d+(?:-[\w.-]+)?$/

/** The value of the text, or what is wrong with it. */
function read(text: string): { value: Json } | { problem: string } {
  if (/^\s*\{/.test(text)) {
    try {
      const value = JSON.parse(text) as Json
      const twice = nameTwice(text)
      return twice === null ? { value } : { problem: `${twice.slice(0, -1).map((part) => (/^[\w$.-]+$/.test(part) ? part : JSON.stringify(startOf(part, 80)))).join(' > ') || 'At the top'}: The name ${JSON.stringify(startOf(twice.at(-1)!, 80))} stands here twice, and only the last one counts.` }
    } catch {
      // it may be YAML with braces, and that reader also says where it ends
      if (text.length > MOST_CHARACTERS.yaml) return { problem: 'This is no JSON.' }
    }
  }
  const where = (position?: { line: number; col: number }) => (position ? `Line ${position.line}, place ${position.col}: ` : '')
  try {
    const document = parseDocument(text, { prettyErrors: true, logLevel: 'error' })
    const [error] = document.errors
    if (error) return { problem: `${where(error.linePos?.[0])}this is neither YAML nor JSON. ${error.message.split(' at line ')[0]!.split('\n')[0]!}.` }
    return { value: document.toJS({ maxAliasCount: 100 }) as Json }
  } catch {
    return { problem: 'This text is too deep, or refers to its own parts too often.' }
  }
}

/** What is wrong with it, with the places, for a person or a model that writes it again. Null: it is right. */
export function openApiProblem(written: string): string | null {
  // some programs write an invisible sign before the first one
  const text = written.replace(/^\ufeff/, '')
  const most = MOST_CHARACTERS[/^\s*\{/.test(text) ? 'json' : 'yaml']
  if (text.length > most) return `This text has more than ${most.toLocaleString('en-US')} characters.`
  if (/^\s*```/.test(text)) return 'Write the document alone, without the marks ``` around it.'
  const found = read(text)
  if ('problem' in found) return found.problem
  const { value } = found
  if (!isGroup(value)) return `This is no OpenAPI document: at the top has to be a group of fields, not ${kindOf(value ?? null)}.`
  if (own(value, 'openapi') === undefined && own(value, 'swagger') !== undefined) return 'This is OpenAPI 2.0 (Swagger). Write 3.0, 3.1 or 3.2, such as "openapi: 3.1.0".'
  const version = own(value, 'openapi')
  const known = typeof version === 'string' ? VERSION.exec(version)?.[1] : undefined
  if (known === undefined) return `${version === undefined ? 'The field "openapi" with the version is missing' : 'The version in "openapi" is not known'}. Write 3.0, 3.1 or 3.2 with its last number, such as "openapi: 3.1.0".`
  const check = new Check(value, known as Version)
  try {
    check.document()
  } catch (error) {
    if (!(error instanceof Enough)) throw error
  }
  const { problems } = check
  return problems.length === 0 ? null : `${problems.join('\n')}${problems.length >= MOST_PROBLEMS ? '\nThere may be more.' : ''}`
}
