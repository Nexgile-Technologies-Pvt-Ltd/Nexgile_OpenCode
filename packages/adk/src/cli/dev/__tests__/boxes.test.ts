/** Which packages need a sealed box on this machine. The service itself runs in apps/agent-runtime/src/__tests__/test-scripts.integration.ts. */
import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { boxImageOf, hasCode, runsCode } from '../boxes.ts'
import { checkFolder, openPackage } from '../../folder.ts'

const around = (env: Record<string, string> = {}) => ({ cwd: resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1'), env, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal })
const read = async (name: string): Promise<AgentPackage> => checkFolder(await openPackage(name, around())).package!

test('a package with a script, by its workflows and by those that they start', async () => {
  const [deliveries, refund] = await Promise.all([read('deliveries'), read('refund')])
  expect([hasCode(deliveries), hasCode(refund)]).toEqual([true, false])
  // the scripts stand in the steps of a loop and of one branch, too
  expect([runsCode(deliveries, { workflows: ['late-delivery'] }), runsCode(deliveries, {}), runsCode(deliveries, { workflows: ['gone'] })]).toEqual([true, false, false])
  const outer = { ...deliveries.workflows['late-delivery']!, id: 'outer', steps: [{ id: 'one', title: 'One', kind: 'workflow' as const, workflow: 'late-delivery' }] }
  const own = { ...outer, id: 'own', steps: [{ id: 'one', title: 'One', kind: 'workflow' as const, workflow: 'own' }] }
  const more = { ...deliveries, workflows: { ...deliveries.workflows, outer, own } }
  expect([runsCode(more, { workflows: ['outer'] }), runsCode(more, { workflows: ['own'] })]).toEqual([true, false])
})

test('a package whose agent has a skill with a program: in its step, as a helper, and when somebody talks with it', async () => {
  const claims = await read('claims')
  expect([hasCode(claims), runsCode(claims, { workflows: ['claim'] }), runsCode(claims, { agents: ['claim-writer'] }), runsCode(claims, { agents: ['gone'] })]).toEqual([true, true, true, false])
  const writer = claims.agents['claim-writer']!
  const withAgents = (agents: AgentPackage['agents']) => ({ ...claims, agents })
  // the other skill has a text and nothing else
  expect(runsCode(withAgents({ 'claim-writer': { ...writer, skills: ['house-style'] } }), { workflows: ['claim'] })).toBe(false)
  expect(runsCode(withAgents({ 'claim-writer': { ...writer, skills: [], always_read: ['claim-letters'] } }), { workflows: ['claim'] })).toBe(true)
  const lead = { ...writer, skills: [], team: { helpers: [{ agent: 'letters', does: 'Writes the letter.' }] } }
  expect(runsCode(withAgents({ 'claim-writer': lead, letters: { ...writer, id: 'letters' } }), { workflows: ['claim'] })).toBe(true)
  // a file that is no program that a box can run, such as a table, needs none
  const files = { ...Object.fromEntries(Object.entries(claims.skillFiles).filter(([id]) => !id.endsWith('.py'))), 'claim-letters/scripts/answer-by.sh': 'date' }
  expect([hasCode({ ...claims, skillFiles: files }), runsCode({ ...claims, skillFiles: files }, { workflows: ['claim'] })]).toEqual([false, false])
})

test('the image of the boxes comes in the version of this command, or has the name in the variable', () => {
  expect(boxImageOf(around())).toMatch(/^ghcr\.io\/nexgile-technologies-pvt-ltd\/agent-box:\d+\.\d+\.\d+$/)
  expect(boxImageOf(around({ NEXGILE_DEV_BOX_IMAGE: 'nexgile/agent-box:dev' }))).toBe('nexgile/agent-box:dev')
  expect(() => boxImageOf(around({ NEXGILE_DEV_BOX_IMAGE: '--privileged' }))).toThrow('NEXGILE_DEV_BOX_IMAGE has the name of an image')
})
