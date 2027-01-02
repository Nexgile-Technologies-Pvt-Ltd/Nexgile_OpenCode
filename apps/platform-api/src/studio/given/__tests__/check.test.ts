/** What the program says about a version before anybody else reads it (LIB-4): what the check of packages finds goes into the answer too. `packages/agent-spec/src/for-others` has the tests of the rest. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { checkPackage } from '@nexgile/agent-spec/check'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { STUDIO_GIVEN_LIMITS as L } from '@nexgile/platform-client'
import { lookBeforeGiving } from '../check.ts'

const REFUND = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/refund')
const beside = { title: 'Late delivery', description: 'Answers customers whose parcel is late.', note: '' }
const look = (files: Array<[string, string]>) => lookBeforeGiving({ files, people: [], licence: 'MIT', beside })
const decoder = new TextDecoder()
const ready = async (id: Parameters<typeof filesOfReady>[0]) => [...(await filesOfReady(id))].map(([path, bytes]): [string, string] => [path, decoder.decode(bytes)])
const codesOf = (files: Array<[string, string]>) => new Set(checkPackage(new Map(files.map(([path, content]) => [path, bytesOfWords(content)])), { cedar, apps: ALL_FACTS, most: Infinity }).findings.map(({ code }) => code))

describe('what the check of packages finds', () => {
  test('a mistake stops it, with the file and the words of the check', async () => {
    const files = (await ready('leave-request')).map(([path, content]): [string, string] => [path, path.startsWith('agents/') ? content.replace(/^model: .*$/m, 'model: nobody-knows-it') : content])
    const looked = look(files)
    if (looked.ok) throw new Error('a mistake went through')
    expect(looked.refusal.places).toMatchObject([{ code: 'mistake', file: expect.stringMatching(/^agents\//), line: expect.any(Number), text: expect.stringContaining('nobody-knows-it') }])
  })

  test('files that are no package stop it', () => {
    expect(look([['agent-package.yaml', 'name: [']])).toMatchObject({ ok: false, refusal: { reason: 'not_for_others', places: [{ code: 'mistake', file: 'agent-package.yaml' }] } })
  })

  test('what waits for the yes of its owner in the next company is no mistake here', async () => {
    // the owner of an action has not approved it yet
    const files = [...new Bun.Glob('**/*').scanSync(REFUND)].map((path): [string, string] => [path.replaceAll('\\', '/'), readFileSync(join(REFUND, path), 'utf8').replace(/^state: approved$/m, 'state: draft')])
    expect([...codesOf(files)].filter((code) => /_NOT_APPROVED$/.test(code)).length, 'the project has a read or a write that nobody has approved').toBeGreaterThan(0)
    const looked = look(files)
    // the example has too few tests for others: what is said about it is nothing else
    const said = looked.ok ? looked.notes : looked.refusal.places
    expect(said.filter(({ code }) => code === 'mistake' || code === 'warning')).toEqual([])
  })

  test('at most so many places are named, and all are counted', async () => {
    const files = await ready('leave-request')
    const many = Array.from({ length: L.places + 20 }, (_, i): [string, string] => [`documents/people-${i}.md`, `---\nid: people-${i}\ntitle: People ${i}\n---\n\nWrite to jo.hansen${i}@harbour-insurance.com.\n\n<!-- Nobody sees this sentence, and a model reads it. -->\n`])
    const looked = look([...files, ...many])
    if (looked.ok) throw new Error('real addresses went through')
    expect(looked.refusal.places).toHaveLength(L.places)
    expect(looked.refusal.total).toBe((L.places + 20) * 2)
  })
})
