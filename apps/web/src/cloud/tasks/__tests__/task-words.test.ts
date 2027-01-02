/** AUT-1: the words of what came in, the fields that are shown, and the command to try an address with, which a shell and `openssl` run here. */
import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { TASK_MESSAGE_REASONS, TASK_MESSAGE_STATES, TASK_WAIT_REASONS } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { curlOf, exampleMessage, fieldsToShow, REASONS, stateOf, STATES, taskProblem, WAITS } from '../task-words'
import { address, message, overview } from './fixtures'

const texts = en as Record<string, string>

describe('the words', () => {
  test('every state, reason and wait has a text of its own', () => {
    const keys = [...TASK_MESSAGE_STATES.map((s) => STATES[s].key), ...TASK_MESSAGE_REASONS.map((r) => REASONS[r]), ...TASK_WAIT_REASONS.map((w) => WAITS[w])]
    expect(keys.filter((key) => !texts[key])).toEqual([])
    expect(new Set(keys).size).toBe(keys.length)
    expect(new Set(keys.map((key) => texts[key])).size).toBe(keys.length)
  })
  test('a run that found nothing new says so', () => {
    expect(texts[stateOf(message(1, { nothingNew: true })).key]).toBe('Nothing new')
    expect(stateOf(message(1, { state: 'working', nothingNew: true })).key).toBe(STATES.working.key)
  })
  test('what went wrong, for each answer of the platform', () => {
    const say = (status: number, code: string, details?: unknown) => texts[taskProblem(Object.assign(new Error('x'), { status, code, details })).key]
    expect(say(409, 'stale')).toBe(texts['cloud.taskStarts.problem.stale']!)
    expect(say(404, 'not_found')).toBe(texts['cloud.taskStarts.problem.gone']!)
    expect(say(409, 'conflict', { reason: 'waiting' })).toBe(texts['cloud.taskStarts.problem.waits']!)
    // AUT-2: a trigger that is there already, one too many, and a kind that is switched off
    expect(say(409, 'conflict', { reason: 'same' })).toBe(texts['cloud.taskStarts.triggers.same']!)
    expect(taskProblem(Object.assign(new Error('x'), { status: 422, code: 'limit_reached' }))).toEqual({ key: 'cloud.taskStarts.triggers.full', values: { number: '10' } })
    expect(say(403, 'feature_disabled')).toBe(texts['cloud.taskStarts.triggers.kindOff']!)
    expect(say(500, 'internal')).toBeTruthy()
  })
})

describe('the fields', () => {
  test('the ones of the instructions first, then the chosen ones, each with an example when one is known', () => {
    const o = overview({ task: { uses: ['title', 'alert.severity'] }, address: address({ fields: ['service', 'title'] }), known: [{ name: 'service', example: 'checkout' }, { name: 'other', example: 'x' }] })
    expect(fieldsToShow(o)).toEqual([{ name: 'title' }, { name: 'alert.severity' }, { name: 'service', example: 'checkout' }])
    expect(fieldsToShow(overview({ address: null }))).toEqual([])
  })
  test('the example has the shape of the message: fields in fields, lists, numbers', () => {
    expect(exampleMessage([{ name: 'title', example: 'Checkout answers 500' }, { name: 'alert.severity', example: 'high' }, { name: 'count', example: '81' }, { name: 'is_new', example: 'true' }, { name: 'items.0.name', example: 'a' }, { name: 'items.1.name', example: 'b' }, { name: 'zip', example: '01234' }])).toEqual({
      title: 'Checkout answers 500',
      alert: { severity: 'high' },
      count: 81,
      is_new: true,
      items: [{ name: 'a' }, { name: 'b' }],
      zip: '01234',
    })
    expect(exampleMessage([])).toEqual({ title: 'Checkout answers 500' })
    expect(exampleMessage([{ name: '__proto__.polluted', example: 'x' }, { name: 'a..b', example: 'x' }, { name: 'constructor.prototype.x', example: 'y' }])).toEqual({ constructor: { prototype: { x: 'y' } } })
    expect(({} as { polluted?: string }).polluted).toBeUndefined()
    // a field that is a text in one message and holds fields in another
    expect(exampleMessage([{ name: 'a', example: 'x' }, { name: 'a.b', example: 'y' }])).toEqual({ a: { b: 'y' } })
    expect(Object.keys(exampleMessage(Array.from({ length: 30 }, (_, i) => ({ name: `f${i}` }))) as object)).toHaveLength(8)
    expect((exampleMessage([{ name: 'text', example: `${'x'.repeat(59)}😀😀` }]) as { text: string }).text.isWellFormed()).toBe(true)
  })
})

/** Runs the command in a shell in which `curl` says what it was given. The shell reads it as somebody pastes it: as an argument, Windows would take some of its `\\` away. */
async function run(command: string, env: Record<string, string> = {}): Promise<string[]> {
  const typed = new Blob([`curl() { for a in "$@"; do printf '%s\\0' "$a"; done; }\n${command}\n`])
  const shell = Bun.spawn(['bash', '-s'], { env: { PATH: process.env.PATH ?? '', ...env }, stdin: typed, stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(shell.stdout).text(), new Response(shell.stderr).text()])
  expect(err).toBe('')
  return out.split('\0').slice(0, -1)
}
const after = (args: string[], flag: string): string[] => args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []))

describe('the command for a terminal', () => {
  const fields = [{ name: 'title', example: `It's "down" $HOME \`id\` \\ ü😀` }, { name: 'severity', example: 'high' }]
  test('says exactly what the message is, whatever stands in it', async () => {
    const args = await run(curlOf({ url: 'https://app.example.test/api/v1/starts/nxs_x', address: address(), fields }))
    expect(args[0]).toBe('https://app.example.test/api/v1/starts/nxs_x')
    expect(JSON.parse(after(args, '-d')[0]!)).toEqual({ title: `It's "down" $HOME \`id\` \\ ü😀`, severity: 'high' })
    expect(after(args, '-H')).toEqual(['Content-Type: application/json'])
  })
  test('signs it, with a secret that the person puts in', async () => {
    const args = await run(curlOf({ url: null, address: address({ signature: { ends: 'abcd', since: address().madeAt } }), fields }), { TASK_ADDRESS: 'https://app.example.test/a', TASK_SECRET: 'made-up secret' })
    const body = after(args, '-d')[0]!
    expect(args[0]).toBe('https://app.example.test/a')
    expect(after(args, '-H')).toEqual(['Content-Type: application/json', `X-Signature-256: sha256=${createHmac('sha256', 'made-up secret').update(body).digest('hex')}`])
  })
  test('carries the id where the address looks for it', async () => {
    const inHeader = await run(curlOf({ url: 'https://a.test', address: address({ idFrom: { in: 'header', name: 'X-Build-Id' } }), fields }))
    expect(after(inHeader, '-H')[1]).toMatch(/^X-Build-Id: try-\d+$/)
    const inField = await run(curlOf({ url: 'https://a.test', address: address({ idFrom: { in: 'field', name: 'build.id' } }), fields: [...fields, { name: 'build.id', example: 'old' }] }))
    expect(JSON.parse(after(inField, '-d')[0]!)).toMatchObject({ build: { id: expect.stringMatching(/^try-\d+$/) }, severity: 'high' })
  })
})
