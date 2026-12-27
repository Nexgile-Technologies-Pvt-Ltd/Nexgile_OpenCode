/** From a procedure to a project whose assistant drafts the agent (docs/cloud/home.md): what is made, and what a second try goes on with. */
import { describe, expect, test } from 'bun:test'
import type { StudioClient } from '../../home-store'
import { matchStudioRoute, studioStartPath } from '../../paths'
import { AgentStarter, projectTitle } from '../start-agent'

const file = (name: string, text = 'Refunds up to 100 euros') => new File([text], name, { type: 'text/markdown' })

function starter(fail: (id: string, count: number) => Error | undefined = () => undefined) {
  const calls: { id: string; input: { body?: Record<string, unknown>; params: Record<string, string>; query?: { name: string } }; options: { idempotencyKey?: string; rawBody?: { contentType: string; bytes: Uint8Array } } }[] = []
  const client = {
    async call(id: string, input: never, options: never) {
      calls.push({ id, input, options })
      const error = fail(id, calls.filter(call => call.id === id).length)
      if (error) throw error
      return { 'studio.projects.create': { id: 'p1' }, 'studio.assistant.addDocument': { id: `d${calls.length}` }, 'studio.assistant.start': { chat: { id: 'c1' } } }[id]
    },
  } as unknown as StudioClient
  return { calls, starter: new AgentStarter(client, 'org') }
}

describe('AgentStarter', () => {
  test('the project, each file, and the first message with them', async () => {
    const { calls, starter: start } = starter()
    expect(await start.start({ text: 'Pay small refunds.', files: [file('Refund_procedure.md'), file('Letters.txt')], words: 'Read the files' })).toEqual({ projectId: 'p1', chatId: 'c1' })
    expect(calls.map(call => call.id)).toEqual(['studio.projects.create', 'studio.assistant.addDocument', 'studio.assistant.addDocument', 'studio.assistant.start'])
    expect(calls[0]!.input.body).toMatchObject({ title: 'Pay small refunds' })
    expect(calls[1]!.input.query).toEqual({ name: 'Refund_procedure.md' })
    expect(new TextDecoder().decode(calls[1]!.options.rawBody!.bytes)).toBe('Refunds up to 100 euros')
    expect(calls[3]!.input.body).toEqual({ text: 'Pay small refunds.', documents: ['d2', 'd3'] })
  })
  test('files without words send a message of their own, words without files no list of files', async () => {
    const files = starter()
    await files.starter.start({ text: ' ', files: [file('Refund_procedure.md')], words: 'Read the file' })
    expect(files.calls.at(-1)!.input.body).toEqual({ text: 'Read the file', documents: ['d2'] })
    const words = starter()
    await words.starter.start({ text: 'Pay small refunds', files: [], words: 'Read the file' })
    expect(words.calls.at(-1)!.input.body).toEqual({ text: 'Pay small refunds' })
  })
  test('a second try goes on after the step that failed: one project, each file read once', async () => {
    const { calls, starter: start } = starter((id, count) => (id === 'studio.assistant.start' && count === 1 ? new Error('offline') : undefined))
    const wanted = { text: 'Pay small refunds', files: [file('a.md')], words: '' }
    await expect(start.start(wanted)).rejects.toThrow('offline')
    expect(start.project).toBe('p1')
    expect(start.documents).toHaveLength(1)
    await start.start(wanted)
    expect(calls.map(call => call.id.split('.').at(-1))).toEqual(['create', 'addDocument', 'start', 'start'])
    expect(new Set(calls.filter(call => call.id === 'studio.assistant.start').map(call => call.options.idempotencyKey)).size).toBe(1)
  })
})

test('the project is called what is wanted, or what the procedure is called', () => {
  expect(projectTitle({ text: 'Pay small refunds. Ask above.', files: [file('x.md')] })).toBe('Pay small refunds')
  expect(projectTitle({ text: '', files: [file('Refund_procedure-2026.pdf')] })).toBe('Refund procedure 2026')
})

test('the address of the page', () => {
  for (const rest of ['start', 'start/']) expect(matchStudioRoute(rest)).toEqual({ page: 'start' })
  expect(matchStudioRoute('start/x')).toEqual({ page: 'notFound' })
  expect(studioStartPath('a b')).toBe('/o/a%20b/studio/start')
})
