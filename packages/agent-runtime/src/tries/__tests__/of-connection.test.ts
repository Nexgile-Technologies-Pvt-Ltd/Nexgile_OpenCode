/** ACT-8: one action of a ready connection, tried on the page of its system. For every action of the catalogue there is a small package that the check lets through. */
import { expect, test } from 'bun:test'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { loadApp } from '@nexgile/agent-connectors/late'
import { type OpenPackage, readPackage } from '@nexgile/agent-spec/files'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { checkedWorkflow } from '../../interpreter/index.ts'
import { problemsOf } from '../../releases/check.ts'
import { aloneCallId, asTried, isAloneAction } from '../draft.ts'
import { CALL_PACKAGE, type CallToTry, isCallOf, packageOfCall, type TriedCall } from '../of-connection.ts'

const called = (call: Partial<TriedCall> = {}): CallToTry => packageOfCall({ app: 'github', action: 'make-commit', connection: 'code', isOfPeople: false, ...call })!
async function openedOf({ archive }: CallToTry): Promise<OpenPackage<AgentPackage>> {
  const unpacked = await unpackPackage(archive)
  if (!unpacked.ok) throw new Error(JSON.stringify(unpacked))
  const read = readPackage(unpacked.files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package
}

test('every action of every system: its package passes the check, its one step can run, and its form is the one that the page shows', async () => {
  let actions = 0
  const wrong: string[] = []
  for (const [app, facts] of Object.entries(ALL_FACTS)) {
    const shown = (await loadApp(app))!
    // the page and the Runtime have to know the same actions, else a button does nothing
    expect(Object.keys(shown.actions).sort()).toEqual(Object.keys(facts.actions).sort())
    for (const action of Object.keys(facts.actions)) {
      actions += 1
      const isOfPeople = !facts.access.includes('itself')
      const call = called({ app, action, isOfPeople })
      const opened = await openedOf(call)
      const { [action]: one } = shown.actions
      const problems = problemsOf(opened).map(({ file, message }) => `${file}: ${message}`)
      if (problems.length > 0) wrong.push(`${app}/${action}: ${problems[0]}`)
      if (call.kind !== (one!.changes ? 'action' : 'read')) wrong.push(`${app}/${action} is a ${call.kind}`)
      if (!Bun.deepEquals(call.input, one!.input)) wrong.push(`${app}/${action}: another form`)
      expect(() => checkedWorkflow(asTried(opened.model), aloneCallId(call.kind, action))).not.toThrow()
      expect(opened.model.connections!.connections['code']).toMatchObject({ kind: 'app', app, access: isOfPeople ? 'person' : 'itself' })
    }
  }
  expect(wrong).toEqual([])
  expect(actions).toBeGreaterThan(700)
}, 60_000)

test('the same action of the same connection is the same draft, and another one is another draft', async () => {
  const digests = [called(), called(), called({ connection: 'other' }), called({ action: 'make-branch' }), called({ isOfPeople: true })].map(({ archive }) => Bun.SHA256.hash(archive, 'hex'))
  expect(new Set([digests[0], digests[1]]).size).toBe(1)
  expect(new Set(digests).size).toBe(4)
})

test('what the catalogue does not have is no action, also when it is a name that every object has', () => {
  expect(packageOfCall({ app: 'github', action: 'no-such-action', connection: 'code', isOfPeople: false })).toBeNull()
  expect(packageOfCall({ app: 'no-such-system', action: 'make-commit', connection: 'code', isOfPeople: false })).toBeNull()
  for (const name of ['constructor', 'toString', '__proto__']) {
    expect(packageOfCall({ app: name, action: 'make-commit', connection: 'code', isOfPeople: false })).toBeNull()
    expect(packageOfCall({ app: 'github', action: name, connection: 'code', isOfPeople: false })).toBeNull()
  }
})

test('a package that somebody wrote is no such try, even when it has the same connection; a try of another connection is not one of this', async () => {
  const { model } = await openedOf(called())
  expect(model.manifest.name).toBe(CALL_PACKAGE)
  expect(isCallOf(model, 'code')).toBe(true)
  expect(isCallOf(model, 'other')).toBe(false)
  expect(isCallOf(model, 'toString')).toBe(false)
  expect(isCallOf({ ...model, manifest: { ...model.manifest, name: 'refund' } }, 'code')).toBe(false)
})

test('only a try of an action alone goes without the check of the package: no workflow that somebody wrote does', () => {
  expect(isAloneAction(aloneCallId('action', 'book-refund'))).toBe(true)
  for (const other of [aloneCallId('read', 'get-invoice'), 'action', 'late-delivery', 'step:late-delivery:record', 'agent:action']) expect(isAloneAction(other)).toBe(false)
})
