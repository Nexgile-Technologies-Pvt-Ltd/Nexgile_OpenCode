/**
 * Texts that an agent reads at every call (LIB-3): where they stand in the instructions, in which order, what is still offered as a tool, and
 * that the page of Studio, which counts with the format package alone, counts the very words that the model gets.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { aboutTokens, alwaysReadWords, roomOf } from '@nexgile/agent-spec/always-read'
import { readPackage } from '@nexgile/agent-spec/files'
import { toldTo } from '@nexgile/agent-spec/judges'
import type { Agent, AgentPackage } from '@nexgile/agent-spec/schema'
import { filesBeside } from '@nexgile/agent-spec/skills'
import { agentsWithTools } from '../../releases/check.ts'
import { lastOf, plannerOf, workerOf } from '../../plans/requests.ts'
import { type AgentStepRequest, agentProblem, agentRequests, runAgentStep } from '../index.ts'
import type { StepPart } from '../types.ts'
import { calls, says, PlayedModel, services } from './support.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
const packageAt = (folder: string) => {
  const root = join(FIXTURES, folder)
  const read = readPackage(new Map(readdirSync(root, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).map((path) => [path.slice(root.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const CLAIMS = packageAt('claims')
const claims = (fields: Partial<Agent>, change: (pkg: AgentPackage) => void = () => undefined): AgentPackage => {
  const pkg = structuredClone(CLAIMS)
  const writer = pkg.agents['claim-writer']!
  delete writer.skills
  Object.assign(writer, fields)
  change(pkg)
  return pkg
}
const requestOf = (pkg: AgentPackage): AgentStepRequest => agentRequests({ dollarsFor: () => '1.10' }).requestFor({
  pkg, agentId: 'claim-writer', key: 'write', scope: { areaId: 'service', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' }, workflowId: 'claim', forPerson: null,
  input: { received: '2027-01-04', claim: 'The pump is broken.' }, observationIds: [], startedAt: '2027-01-04T09:00:00Z',
})
/** Plays the agent, and gives what the model got: with a tool that it calls, twice. */
async function read(pkg: AgentPackage, asked?: [string, Record<string, string>]) {
  const model = new PlayedModel([...(asked ? [says('', calls(asked))] : []), says('{"letter":"Dear customer","answer_by":"2027-01-18"}')])
  const result = await runAgentStep(requestOf(pkg), services(model))
  return { told: model.requests.map(({ instructions }) => instructions), tools: model.requests[0]!.tools.map(({ name }) => name), messages: result.messages }
}
const { role, instructions } = CLAIMS.agents['claim-writer']!
const own = (pkg: AgentPackage) => (name: string) => ({ body: pkg.skills[name]!.body, files: filesBeside(pkg.skillFiles, name) })

describe('texts that are always read', () => {
  test('stand first, in the order of the agent, each with its name, before what the agent itself is told', async () => {
    for (const order of [['house-style', 'claim-letters'], ['claim-letters', 'house-style']]) {
      const pkg = claims({ always_read: order })
      const { told: [words] } = await read(pkg)
      expect(words).toStartWith('# What you always know\n')
      expect(words).toStartWith(alwaysReadWords(order.map((name) => ({ name, ...own(pkg)(name) }))))
      const places = [...order.map((name) => `<text name="${name}">\n${pkg.skills[name]!.body.trim()}`), role.trim(), instructions.trim(), '# Your answer'].map((part) => words!.indexOf(part))
      expect(places).not.toContain(-1)
      expect(places).toEqual([...places].sort((a, b) => a - b))
    }
  })

  test('are there at every call of the step, and the same each time', async () => {
    const { told } = await read(claims({ always_read: ['house-style', 'claim-letters'] }), ['read-skill', { name: 'claim-letters', file: 'references/tone.md' }])
    expect(told).toHaveLength(2)
    expect(told[1]).toBe(told[0]!)
  })

  test('are there for whoever plans, for each worker, and for whoever puts the parts together', async () => {
    const pkg = claims({ always_read: ['house-style', 'claim-letters'] })
    const whole = requestOf(pkg)
    const { limits } = whole.agent
    const part: StepPart = { title: 'Your part', rule: 'Do your part.', data: [], last: 'Begin.' }
    const always = alwaysReadWords(['house-style', 'claim-letters'].map((name) => ({ name, ...own(pkg)(name) })))
    const parts = [
      plannerOf(whole, { part, isFirst: true, hasTools: false, accepts: () => null, limits }),
      workerOf(whole, { part, tools: new Set(), model: whole.agent.model, ends: whole.ends!, limits }),
      lastOf(whole, { part, things: [], limits }),
    ]
    for (const request of parts) {
      const model = new PlayedModel([says('{}'), says('{}'), says('{}'), says('{}')])
      await runAgentStep(request, services(model))
      expect(model.requests[0]!.instructions).toStartWith(always)
      expect(model.requests[0]!.instructions).toContain('# Your part\n\nDo your part.')
    }
  })

  test('are no tool any more, only their files and programs are', async () => {
    const alone = await read(claims({ always_read: ['house-style'] }))
    expect(alone.tools).toEqual([])
    expect(alone.told[0]).not.toContain('read-skill')
    expect(alone.told[0]).not.toContain('# Know-how')
    const pkg = claims({ always_read: ['claim-letters', 'house-style'] })
    const { told: [words], tools, messages } = await read(pkg, ['read-skill', { name: 'claim-letters', file: 'references/tone.md' }])
    expect(tools).toEqual(['read-skill', 'run-skill-program'])
    expect(words).toContain('Its files, which the tool "read-skill" gives you by their path in "file":\n\n- assets/paper.png (77 bytes, no text)\n')
    expect(words).toContain('- scripts/answer_by.py (179 bytes, a program in Python that "run-skill-program" can start)\n</text>')
    expect(words).toContain('# Know-how\n\nWhere a text tells you to run a program of its know-how, use the tool "run-skill-program"')
    expect(messages.find((one) => one.role === 'tool')).toMatchObject({ isError: false, text: pkg.skillFiles['claim-letters/references/tone.md']! })
  })

  test('beside one that is opened when it is needed: the list names only that one', async () => {
    const pkg = claims({ always_read: ['house-style'], skills: ['claim-letters'] })
    const { told: [words], tools, messages } = await read(pkg, ['read-skill', { name: 'claim-letters' }])
    expect(tools).toEqual(['read-skill', 'run-skill-program'])
    expect(words).toContain('Read it before you do what it is about:\n\n- claim-letters: ')
    expect(words).not.toContain('- house-style: ')
    expect(words).not.toContain(pkg.skills['claim-letters']!.body.trim())
    expect(messages.find((one) => one.role === 'tool')).toMatchObject({ isError: false, text: expect.stringContaining(pkg.skills['claim-letters']!.body.trim()) })
    // the check refuses one that stands in both lists; the Runtime tells it once
    const both = await read(claims({ always_read: ['house-style'], skills: ['house-style'] }))
    expect(both.tools).toEqual([])
    expect(both.told[0]!.split(pkg.skills['house-style']!.body.trim())).toHaveLength(2)
  })

  test('take the room that Studio says, within 5 %', async () => {
    const without = (await read(claims({}))).told[0]!
    for (const order of [['house-style'], ['claim-letters', 'house-style']]) {
      const pkg = claims({ always_read: order }, (all) => { all.skills['house-style']!.body = `${'We write as one person writes to another, and we say what happens next. '.repeat(60)}\n` })
      const added = aboutTokens((await read(pkg)).told[0]!) - aboutTokens(without)
      const { tokens } = roomOf(order, own(pkg))
      expect(Math.abs(tokens - added) / added).toBeLessThan(0.05)
    }
  })

  test('belong to what a judge reads as told to the agent, before its other texts', () => {
    const pkg = claims({ always_read: ['house-style'], skills: ['claim-letters'] })
    const told = toldTo(pkg, ['claim-writer'])
    expect(told).toContain(`## house-style\n${pkg.skills['house-style']!.body.trim()}`)
    expect(told.indexOf('## house-style')).toBeLessThan(told.indexOf('## claim-letters'))
  })

  test('need a model with tools only when they have files', () => {
    const { model } = CLAIMS.agents['claim-writer']!
    const bare = (more: Partial<Agent>) => agentsWithTools(claims({ tools: [], ...more }, (all) => { const one = all.agents['claim-writer']!; delete one.memory; delete one.calculate; delete one.write_files }), model).includes('claim-writer')
    expect([bare({}), bare({ always_read: ['house-style'] }), bare({ always_read: ['claim-letters'] }), bare({ skills: ['house-style'] })]).toEqual([false, false, true, true])
  })

  test('that the release does not hold stop the agent before a model is asked', () => {
    expect(agentProblem(claims({ always_read: ['nowhere'] }), 'claim-writer')).toBe('agents/claim-writer.yaml: the release has no skill "nowhere".')
    expect(agentProblem(claims({ always_read: ['house-style'] }), 'claim-writer')).toBeNull()
  })
})

test('an agent without the field is told exactly what it was told before', async () => {
  // written down with the code of before this field, from the package as it is in the repository. Since then everybody is told that what stands on a picture is data too,
  // and that no first name says whether somebody is Mr or Ms
  const { told: [words] } = await read(structuredClone(CLAIMS))
  expect(words).not.toContain('What you always know')
  expect(words).toStartWith(role.trim())
  const before = words!.replace(/\n- Whether somebody is addressed as Mr or Ms.*/u, '')
  expect(before).not.toBe(words!)
  expect(createHash('sha256').update(before).digest('hex')).toBe('1acf6100d8775438a5270d07a5071034420037d0ba29018f538a4141a659fd3f')
})
