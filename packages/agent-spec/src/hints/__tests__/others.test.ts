/** What the editor offers in a step or a helper of another package, when the page knows the projects that this person may see. */
import { describe, expect, test } from 'bun:test'
import type { KnownSystems } from '../../apps/index.ts'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import { readPackage } from '../../files/index.ts'
import { offersTo } from '../../others/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { hintsAt } from '../index.ts'

const offers = offersTo(readPackage(good('credit-check')).package.model as AgentPackage, 'new-offer')
const SYSTEMS: KnownSystems = {
  apps: {},
  packages: [
    { name: 'credit-check', title: 'Credit check', releases: [{ version: '3.2.0', offers }, { version: '3.1.0', offers: offers.filter(({ kind }) => kind === 'workflow') }, { version: '3.0.0', offers: [] }] },
    { name: 'stock', title: 'What is in stock', releases: [{ version: '1.0.0', offers: [{ ...offers[0]!, id: 'look' }] }] },
  ],
}
const FLOW = 'workflows/new-offer.yaml'
const WRITER = 'agents/writer.yaml'
const TEST = 'tests/pays-first.yaml'
const files = good('new-offer')

/** A file with `from` replaced by `to`, which holds the cursor as "§". */
function ask(path: string, from: string | RegExp, to: string, systems: KnownSystems | undefined = SYSTEMS) {
  const written = text(files.get(path)).replace(from, () => to)
  const offset = written.indexOf('§')
  if (offset < 0) throw new Error(`"${from}" is not in ${path}.`)
  const now = written.replace('§', '')
  const found = hintsAt(files, path, now, offset, { systems })
  const take = (label: string) => {
    const hint = found!.hints.find((one) => one.label === label)!
    return now.slice(0, found!.from) + (hint.insert ?? label) + now.slice(found!.to)
  }
  return { hints: found?.hints ?? [], labels: found?.hints.map(({ label }) => label) ?? [], checks: (label: string) => checkPackage(new Map(files).set(path, bytes(take(label)))).findings.map(({ message }) => message) }
}

describe('a step that calls a flow of another package', () => {
  test('offers the packages, their flows and the releases that have them', () => {
    const packages = ask(FLOW, 'package: credit-check', 'package: §')
    expect(packages.hints).toMatchObject([{ label: 'credit-check', title: 'Credit check' }, { label: 'stock', title: 'What is in stock' }])
    expect(packages.checks('credit-check')).toEqual([])
    const flows = ask(FLOW, 'workflow: check-customer', 'workflow: §')
    expect(flows.hints).toMatchObject([{ label: 'check-customer', title: 'Check the customer' }])
    expect(flows.checks('check-customer')).toEqual([])
    const releases = ask(FLOW, 'release: ^3.2', 'release: §')
    expect(releases.labels).toEqual(['^3.2.0', '3.2.0', '3.1.0'])
    expect(releases.checks('^3.2.0')).toEqual([])
  })
  test('offers the fields that are expected, in "with" and behind the step', () => {
    expect(ask(FLOW, 'with: { customerId: "${input.customerId}", amount: "${input.total}" }', 'with: { § }').labels).toEqual(['customerId', 'amount'])
    expect(ask(FLOW, 'onAccount: ${steps.check-customer.output.onAccount}\n\n', 'onAccount: ${steps.check-customer.output.§}\n\n').labels.filter((label) => label.startsWith('steps.'))).toEqual(['steps.check-customer.output', 'steps.check-customer.output.onAccount'])
  })
  test('without a package it is one of this package', () => {
    expect(ask(FLOW, /package: credit-check\n {4}release: \^3.2\n {4}workflow: check-customer/, 'workflow: §').labels).not.toContain('check-customer')
  })
})

test('a helper of another package: its package, its release and its name', () => {
  expect(ask(WRITER, 'agent: credit-expert', 'agent: §').hints).toMatchObject([{ label: 'credit-expert', title: 'Knows how a customer pays' }])
  // "stock" has no agent, and 3.1.0 had none
  expect(ask(WRITER, 'package: credit-check', 'package: §').labels).toEqual(['credit-check'])
  expect(ask(WRITER, 'release: ^3.2', 'release: §').labels).toEqual(['^3.2.0', '3.2.0'])
})

test('a test is offered what the package calls, with the fields of its answer', () => {
  expect(ask(TEST, /package: credit-check/, 'package: §').labels).toEqual(['credit-check'])
  expect(ask(TEST, /workflow: check-customer/, 'workflow: §').labels).toEqual(['check-customer'])
  expect(ask(TEST, /gave: \{ onAccount[^}]*\}/, 'gave: { § }').labels).toEqual(['onAccount'])
})

test('nothing is offered to who may see no other project, and names of the language are none', () => {
  for (const systems of [undefined, { apps: {} }, { apps: {}, packages: [] }]) {
    expect(ask(FLOW, 'package: credit-check', 'package: §', systems as KnownSystems).labels).toEqual(systems === undefined ? ['credit-check', 'stock'] : [])
    expect(ask(FLOW, 'workflow: check-customer', 'workflow: §', { apps: {} }).labels).toEqual([])
  }
  expect(ask(FLOW, /package: credit-check\n {4}release: \^3.2\n {4}workflow: check-customer/, 'package: constructor\n    workflow: §').labels).toEqual([])
})
