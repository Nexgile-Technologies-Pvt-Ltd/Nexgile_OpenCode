/** DBR-5 (#1016): what the integration tests of feature flags share: the made-up shop's list of flags, and feature documents whose rules name them. */
import { CheckedConfigTable, ConfigTableImported, FeatureFlags, type FeatureFlag } from '@nexgile/platform-client'
import { FLAGS_SHOP_FILE } from '../../../../../../packages/code-graph/src/__tests__/flags-shop.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { fileOf } from './made-up-tables.ts'
import { applyServerChange } from '../../collab/index.ts'
import { A, call, day, good, ofProject, orgPath, P, project, type Doc } from './tables-world.ts'

let n = 0
/** A list of flags with other states: `new-pricing production` → `off`. A line that is gone: null. */
export function flagsWith(states: Record<string, string | null>, more = ''): string {
  const [head, ...lines] = FLAGS_SHOP_FILE.trimEnd().split('\n')
  const now = lines.flatMap((line) => {
    const [name, environment, , date] = line.split(',')
    const state = states[`${name} ${environment}`]
    return state === null ? [] : [state === undefined ? line : `${name},${environment},${state},${date}`]
  })
  return [head, ...now, ''].join('\n') + more
}

export const flagsFile = (text: string, name = 'flags.csv') => fileOf(text, name)
export async function checkFlags(text = FLAGS_SHOP_FILE, over: Record<string, unknown> = {}, who: Person = P.editor): Promise<CheckedConfigTable> {
  return CheckedConfigTable.parse(good(await call(who, 'POST', ofProject('/check'), { file: flagsFile(text), flags: {}, ...over })).body)
}
export const flagsBody = (text = FLAGS_SHOP_FILE, over: Record<string, unknown> = {}) => ({ file: flagsFile(text), name: `Flags ${++n}`, key: ['flag', 'environment'], takenOn: day(), flags: { live: ['production'] }, ...over })
export async function createFlags(text = FLAGS_SHOP_FILE, over: Record<string, unknown> = {}, of = project): Promise<ConfigTableImported> {
  return ConfigTableImported.parse(good(await call(P.owner, 'POST', ofProject('', of), flagsBody(text, over)), 201).body)
}
export const flagsAgain = (id: string, text: string, over: Record<string, unknown> = {}, who: Person = P.owner) => call(who, 'POST', ofProject(`/${id}/imports`), { file: flagsFile(text), takenOn: day(), version: 1, flags: { live: ['production'] }, ...over })
export async function importedFlags(id: string, text: string, version: number, over: Record<string, unknown> = {}): Promise<ConfigTableImported> {
  return ConfigTableImported.parse(good(await flagsAgain(id, text, { version, ...over }), 201).body)
}

export const askFlags = (id: string, query = '', who: Person | null = P.viewer, of = project): Promise<Answer> => call(who, 'GET', ofProject(`/${id}/flags${query}`, of))
export const flagsOf = async (id: string, query = '', who?: Person): Promise<FeatureFlags> => FeatureFlags.parse(good(await askFlags(id, query, who)).body)
export const byName = (flags: FeatureFlags): Record<string, FeatureFlag> => Object.fromEntries(flags.items.map((flag) => [flag.name, flag]))

/** The feature document of the shop: a rule of each path that is live, and one that is not. */
export const PRICES = `# Prices

## Overview

What an order costs.

## Requirements

- REQ-PRC-001: Only while \`new-pricing\` is on (on in production since 3 March 2026), an order of 100 or more gets 5 % off.
- REQ-PRC-002: For a part of the customers, those for whom \`express-delivery\` is on (20 % in production since 2 November 2026), an order arrives in 1 day.
- REQ-PRC-003: A quote is valid for 30 days.

## Behaviour and rules

- REQ-PRC-004: An order is priced once.

## Not live

- Only while \`loyalty-points\` is on (off in production since 11 May 2026), an order collects a point for each 10 (\`src/loyalty.ts:6\`).
- Only while \`new-pricing\` is off, an order below 50 pays 4 more (\`src/pricing.ts:7\`).
`

export async function featureOf(markdown = PRICES, of = project): Promise<Doc> {
  const made = good(await call(P.owner, 'POST', orgPath(`/spec-projects/${of}/documents`), { kind: 'feature', name: `feature-${++n}`, title: `Prices ${n}` }), 201)
  const id = made.body.id as string
  await applyServerChange(A, id, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
  return { id, specId: '' }
}
