/** What counts, and when the model is not asked any more. Without a service (STU-3). */
import { describe, expect, test } from 'bun:test'
import { ScriptedModel, type Reply } from '@nexgile/agent-runtime/testing'
import type { StudioDraft } from '@nexgile/platform-client'
import type { ModelTurn } from '../../../src/studio/assistant/__tests__/assistant-world.ts'
import { DESCRIPTIONS } from '../descriptions.ts'
import { isMet, judge, type Measured, type Result } from '../measure.ts'
import { realModel } from '../real-model.ts'

const WORKFLOW = { path: 'workflows/refund.yaml', change: 'added', content: 'title: Up to 2,000 euros\n' } as const
const FINDING = { code: 'NOT_REACHED', severity: 'warning', file: WORKFLOW.path, line: 3, message: 'Nobody comes here.', fix: 'Take it out.' }
const draft = (files: object[], check: object | null = {}): StudioDraft => ({ files, check: check && { ok: true, errors: 0, warnings: 0, findings: [], rest: 0, waiting: [], ...check } }) as unknown as StudioDraft

describe('what a draft is worth', () => {
  test.each<[string, StudioDraft | null, Result, string[]]>([
    ['none', null, 'no_draft', []],
    ['one that only deletes', draft([{ ...WORKFLOW, change: 'deleted', content: null }]), 'no_draft', []],
    ['no workflow', draft([{ path: 'agent-package.yaml', change: 'added', content: '2000' }]), 'no_workflow', ['It has agent-package.yaml.']],
    ['one that nobody could check', draft([WORKFLOW], null), 'too_large', []],
    ['only a warning', draft([WORKFLOW], { warnings: 1, findings: [FINDING] }), 'warnings', ['NOT_REACHED in workflows/refund.yaml, line 3: Nobody comes here.']],
    ['an error', draft([WORKFLOW], { ok: false, errors: 1, warnings: 1, findings: [{ ...FINDING, file: '', line: undefined }] }), 'errors', ['NOT_REACHED in the package: Nobody comes here.']],
    ['entries that wait for their owner', draft([WORKFLOW], { waiting: ['ontology/rules/a.yaml'] }), 'clean', []],
    ['another amount', draft([{ ...WORKFLOW, content: 'title: Up to 12,000 euros\n' }]), 'number_missing', ['Nothing in the draft says 2000.']],
  ])('%s', (_name, given, result, why) => {
    expect(judge(given, { holds: ['2000'] })).toEqual({ result, why })
  })
})

test('both targets have to be met, by the whole set', () => {
  /** So many without findings, and so many that asked about their gap. */
  const measured = (clean: number, asked: number, all = 30) =>
    isMet({ descriptions: DESCRIPTIONS.slice(0, all).map(({ kind }, at) => ({ result: at < clean ? 'clean' : 'errors', asked: kind === 'gaps' ? at - 20 < asked : null }) as Measured), used: {} as never, left: [] })
  expect([measured(24, 8), measured(30, 10), measured(23, 10), measured(30, 7), measured(29, 9, 29)]).toEqual([true, true, false, false, false])
})

describe('the model', () => {
  /** An answer that the model works on, without a service. */
  async function play(script: Reply, more: Partial<ModelTurn['req']> = {}) {
    const events: object[] = []
    const stopped: string[] = []
    const model = new ScriptedModel((request, place) => script(request, place))
    const turn = {
      req: { chatId: 'chat', messageId: 'answer', prompt: 'Everything.', followUp: 'Only this.', mcp: { url: '', token: 'made-up' }, maxCostUsd: 5, ...more },
      call: (name: string) => Promise.resolve({ isError: false, result: {}, text: `${name} was here` }),
      push: (event: object) => void events.push(event),
      done: (text: string) => void events.push({ kind: 'done', text }),
    } as unknown as ModelTurn
    const world = { stopped, client: () => Promise.resolve({ listTools: () => Promise.resolve({ tools: [{ name: 'read_package', description: 'Reads the package.', inputSchema: { type: 'object' } }] }) }) } as never
    const player = realModel({ world, model, areaId: 'studio', role: 'main' })
    return { events, stopped, model, player, turn }
  }
  const look = { calls: [{ name: 'read_package', input: {} }] }

  test('is not asked again when the service has stopped the answer', async () => {
    const { events, stopped, model, player, turn } = await play(() => {
      stopped.push('answer')
      return look
    })
    await player.play(turn)
    await player.finished('answer')
    expect([model.requests.length, events]).toEqual([1, []])
  })

  test('is given up after 40 answers', async () => {
    const { events, model, player, turn } = await play(() => look)
    await player.play(turn)
    expect(model.requests).toHaveLength(40)
    expect(events).toMatchObject([{ kind: 'error', error: 'turn_failed', usage: { toolCalls: 40, model: 'scripted-1-2027-01-04' } }])
  })

  test('that breaks ends the answer, and the reason is kept', async () => {
    const { events, player, turn } = await play(() => Promise.reject(new Error('The line was cut.')))
    await player.play(turn)
    await player.finished('answer')
    expect([events, player.problems.get('answer')]).toEqual([[{ kind: 'error', error: 'turn_failed' }], 'The line was cut.'])
  })
})
