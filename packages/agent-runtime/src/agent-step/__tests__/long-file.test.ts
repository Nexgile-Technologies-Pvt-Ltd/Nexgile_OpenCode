/** A file whose pages others read behind the run (STP-7): the step waits for them without a program, also over a restart, and never longer than the run has time. */
import { describe, expect, test } from 'bun:test'
import { pagesSignal } from '../../contracts/index.ts'
import { type CaseFiles, type FileOfCase, runAgentStep } from '../index.ts'
import type { StepTool } from '../types.ts'
import { calls, GOOD, nothingKept, PlayedGateway, PlayedModel, ProcessStopped, says, services, stepRequest, TestContext } from './support.ts'

const SCAN: FileOfCase = { name: 'plans.pdf', kind: 'text', parts: [{ place: 'Page 1', text: 'Hall 2 has 212 rooms.' }], notes: [] }
const named = (until?: Date) => ({ ...stepRequest(), input: { plans: 'file-1' }, files: [{ field: 'plans', id: 'file-1' }], ...(until && { until }) })
const readMail: StepTool = { ref: { kind: 'read', id: 'read-mail' }, name: 'read-mail', title: 'Read a mail', description: 'Reads a mail.', input: { type: 'object', properties: {} } }

/** Files of which the pages are read once `isRead`. */
function files(scan = SCAN) {
  const state = { isRead: false, asked: [] as string[], reads: 0 }
  const of: CaseFiles = {
    read: async () => (state.reads++, state.isRead ? scan : { name: 'plans.pdf', kind: 'no_text', why: 'scan' }),
    readOrWait: async (_scope, id, stepKey) => (state.asked.push(`${id} ${stepKey}`), state.isRead ? { file: scan } : { waitsForPages: 'w-1' }),
    rows: async () => null,
  }
  return { state, of }
}

describe('a file with many scanned pages', () => {
  test('the run waits for them, also when its program ends meanwhile, and then the agent has the whole text', async () => {
    const [{ state, of }, model, kept] = [files(), new PlayedModel([says(GOOD)]), nothingKept()]
    const step = () => runAgentStep(named(), services(model, undefined, { ctx: new TestContext(kept), files: of }))
    // nobody is in the memory while it waits
    await expect(step()).rejects.toThrow(ProcessStopped)
    expect([[...kept.steps.keys()].at(-1), state.asked, model.requests]).toEqual(['check/file-1', ['file-1 check/file-1'], []])
    state.isRead = true
    kept.signals.set(pagesSignal('w-1'), [null])
    expect(await step()).toMatchObject({ kind: 'done' })
    // what was asked stays asked
    expect([state.asked.length, state.reads, model.requests[0]!.messages[0]!.text.includes('Hall 2 has 212 rooms.')]).toEqual([1, 1, true])
  })

  test('nobody waits longer than the run has time', async () => {
    const [{ of }, model] = [files(), new PlayedModel([says(GOOD)])]
    const result = await runAgentStep(named(new Date('2027-01-04T10:00:00Z')), services(model, undefined, { files: of }))
    expect(result).toMatchObject({ kind: 'failed', code: 'overdue', message: 'The file in "plans": The time of the run was over before all pages of this file were read.' })
    expect(model.requests).toEqual([])
  })

  test('one whose pages are read already waits for nothing, and a run from before there was such a wait goes on with what it has', async () => {
    const [{ state, of }, model, kept] = [files(), new PlayedModel([says(GOOD), says(GOOD)]), nothingKept()]
    state.isRead = true
    const ctx = new TestContext(kept)
    expect(await runAgentStep(named(), services(model, undefined, { ctx, files: of }))).toMatchObject({ kind: 'done' })
    expect([ctx.waits, state.reads]).toEqual([[], 0])
    state.isRead = false
    const again = new TestContext({ ...nothingKept(), steps: new Map([['check/file-1', kept.steps.get('check/file-1')!]]) })
    expect(await runAgentStep(named(), services(model, undefined, { ctx: again, files: of }))).toMatchObject({ kind: 'done' })
    expect([again.waits, state.asked.length]).toEqual([[], 1])
  })

  test('the same for one that a tool has brought and the agent opens', async () => {
    const { state, of } = files()
    const gateway = new PlayedGateway({ 'read-mail': () => ({ kind: 'done', output: { files: ['file-1'] }, receipt: 'seen-1' }) })
    const model = new PlayedModel([says('', calls(['read-mail', {}, 'call-1'])), says('', calls(['open-file', { file: 'file-1' }, 'call-2'])), says(GOOD)])
    const kept = nothingKept()
    const request = (until?: Date) => ({ ...stepRequest({ tools: [readMail], opensFiles: true }), ...(until && { until }) })
    const parts = () => services(model, gateway, { ctx: new TestContext(kept), files: of })
    await expect(runAgentStep(request(), parts())).rejects.toThrow(ProcessStopped)
    state.isRead = true
    kept.signals.set(pagesSignal('w-1'), [null])
    expect(await runAgentStep(request(), parts())).toMatchObject({ kind: 'done' })
    expect(JSON.stringify(model.requests.at(-1)!.messages)).toContain('Hall 2 has 212 rooms.')

    const late = new PlayedModel([says('', calls(['read-mail', {}, 'call-1'])), says('', calls(['open-file', { file: 'file-1' }, 'call-2'])), says(GOOD)])
    expect(await runAgentStep(request(new Date('2027-01-04T10:00:00Z')), services(late, gateway, { files: files().of }))).toMatchObject({ kind: 'failed', code: 'overdue' })
  })
})
