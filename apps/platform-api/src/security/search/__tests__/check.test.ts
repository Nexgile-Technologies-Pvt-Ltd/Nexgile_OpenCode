/** SCN-2: what an agent says of files and lines is held against the code. */
import { describe, expect, test } from 'bun:test'
import type { Suspicion } from '@nexgile/spec-model/agent-jobs-search'
import { WEAKNESS_KINDS } from '@nexgile/shared/security-scan/weakness-kinds'
import { filesNamed, lineOf, linesAround, pathInRepository, settleSteps, settleSuspicion } from '../check.ts'
import { hintsFor, kindOfAnswer, SEARCHED_KINDS } from '../kinds.ts'

/** Made up, and put together here: a whole one in a file looks like a real one. */
const KEY = ['sk', 'live', 'Zq8wE2rT4yU6iO8pA1sD3fG5'].join('_')
const STORE = ['import { db } from "./db"', '', 'export async function find(id: string) {', '  const rows = await db.query(`select * from orders where id = ${id}`)', '  return rows[0]', '}', '', 'export const all = () => db.query("select 1")', '}']
const code = (path: string) => ({ 'src/store.ts': STORE, 'src/keys.ts': [`const apiKey = "${KEY}"`] })[path] ?? null
const at = (file: string, line: number, text: string) => ({ file, line, code: text, what: 'it goes on' })

describe('the line of a step', () => {
  test('is the one that was named, else the nearest with the same code, else the only one', () => {
    expect(lineOf(STORE, { line: 4, code: 'const rows = await db.query(`select * from orders where id = ${id}`)' })).toBe(4)
    expect(lineOf(STORE, { line: 2, code: 'const rows=await db.query(`select * from orders where id = ${id}`)' })).toBe(4)
    expect(lineOf(STORE, { line: 900, code: 'return rows[0]' })).toBe(5)
    expect(lineOf([...Array<string>(200).fill('go()'), 'x'], { line: 900, code: 'go()' })).toBeNull()
  })
  test('is nowhere when the file has no such code, and stands when the agent copied none', () => {
    expect(lineOf(STORE, { line: 4, code: 'exec(userInput)' })).toBeNull()
    expect(lineOf(STORE, { line: 4, code: '' })).toBe(4)
    expect([lineOf(STORE, { line: 2, code: '' }), lineOf(STORE, { line: 90, code: '' }), lineOf([], { line: 1, code: 'a' })]).toEqual([null, null, null])
  })
  test('a key that the agent wrote as stars is no other code', () => expect(lineOf(code('src/keys.ts')!, { line: 1, code: 'const apiKey = "***"' })).toBe(1))
})

describe('a claim', () => {
  const claim: Suspicion = { kind: 'sql_injection', cwe: [89], severity: 'high', certainty: 'sure', title: 'Orders of others', why: 'why', proposal: '', steps: [at('src/away.ts', 3, 'x'), at('/data/workspaces/.agent-jobs/a-b/src/store.ts', 3, 'export async function find(id: string) {'), at('./src/store.ts', 5, 'await db.query(`select * from orders where id = ${id}`)')] }
  test('keeps the steps that are there, with the code as it is written', () => {
    expect(settleSuspicion(claim, code)?.steps).toEqual([at('src/store.ts', 3, 'export async function find(id: string) {'), at('src/store.ts', 4, 'const rows = await db.query(`select * from orders where id = ${id}`)')])
    expect(filesNamed([claim])).toEqual(['src/away.ts', 'src/store.ts'])
  })
  test('is dropped when its end is not there', () => {
    expect(settleSuspicion({ ...claim, steps: claim.steps.slice(0, 1) }, code)).toBeNull()
    expect(settleSteps([], code)).toBeNull()
  })
  test('the same place twice is one step', () => expect(settleSteps([at('src/store.ts', 4, ''), at('src/store.ts', 5, ''), at('src/store.ts', 4, '')], code)?.map((s) => s.line)).toEqual([5, 4]))
  test('nothing secret is kept, whoever wrote it', () => {
    const settled = settleSuspicion({ ...claim, kind: 'secret_in_code', why: `The key ${KEY} works`, steps: [{ ...at('src/keys.ts', 1, 'const apiKey = "***"'), what: `apiKey = "${KEY}"` }] }, code)
    expect(settled).not.toBeNull()
    expect(JSON.stringify(settled)).not.toContain(KEY.slice(0, 14))
    expect(linesAround(code('src/keys.ts'), 1)).not.toContain(KEY.slice(0, 14))
  })
  test('the lines around it have their numbers', () => {
    expect(linesAround(STORE, 4, 1)).toBe(`3 ${STORE[2]}\n4 ${STORE[3]}\n5 ${STORE[4]}`)
    expect(linesAround(null, 4)).toBe('')
  })
  test('the folder of a job is no part of a path', () => expect(['/data/workspaces/.agent-jobs/x-1/a/b.ts', './a/b.ts', '/a/b.ts', 'a/b.ts'].map(pathInRepository)).toEqual(Array(4).fill('a/b.ts')))
})

describe('kinds', () => {
  test('each is one of the list of findings, and other names lead to it', () => {
    for (const { id, what } of SEARCHED_KINDS) expect([Object.hasOwn(WEAKNESS_KINDS, id), what.length > 30]).toEqual([true, true])
    expect([kindOfAnswer('sql_injection'), kindOfAnswer('xss'), kindOfAnswer('idor'), kindOfAnswer('nothing'), kindOfAnswer('constructor'), kindOfAnswer('')]).toEqual(['sql_injection', 'cross_site_scripting', 'missing_access_check', null, null, null])
  })
  test('hints are only those of the languages that are there', () => {
    expect(hintsFor(['a.go']).every((h) => h.startsWith('Go:') || h.includes('return'))).toBe(true)
    expect(hintsFor(['a.py', 'b.php'])).toHaveLength(4)
    expect(hintsFor(['a.rb', 'b.html'])).toEqual([])
  })
})
