/**
 * MCH-4, "Write it for me": what the card says of each state, why one ended, and the refusals of the routes. Pressing is in
 * `apps/web/e2e/environments.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { ENVIRONMENT_PROPOSAL_FAILURES, ENVIRONMENT_PROPOSAL_STATES, isActiveProposal, PlatformApiError, type EnvironmentProposalView } from '@nexgile/platform-client'
import { mayTryAgain, openProposal, proposalFailure, proposalName, proposalProblem, proposalSaid, proposalState, tryResult } from '../pages/environment-proposals-model'
import { build, proposal } from './environments-fixtures'

const words = en as Record<string, string>
const say = ({ key, values = {} }: { key: string; values?: Record<string, string | number> }): string => {
  const text = words[key] ?? words[`${key}_${values.count === 1 ? 'one' : 'other'}`]
  if (text === undefined) throw new Error(`No words for ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? `{{${name}}}`))
}
const at = () => 'Today, 2:10'
const pr = (state: 'open' | 'merged' | 'closed') => ({ number: 7, url: 'https://github.example/acme/shop-demo/pull/7', state })
const said = (over: Partial<EnvironmentProposalView>) => proposalSaid(proposal(over), at).map(say).join(' ')

describe('one of them', () => {
  test('its pill, in every state', () => {
    const pill = (over: Partial<EnvironmentProposalView>) => { const s = proposalState(proposal(over)); return `${s.tone}: ${say(s)}` }
    expect(ENVIRONMENT_PROPOSAL_STATES.map(state => pill({ state }))).toEqual(['busy: Writing', 'busy: Trying it', 'busy: Opening the pull request', 'good: Waits for a merge', 'bad: Did not work', 'quiet: Stopped'])
    expect(pill({ pullRequest: pr('merged') })).toBe('good: Merged')
    expect(pill({ pullRequest: pr('closed') })).toBe('quiet: Closed')
    expect(pill({ state: 'building', stopping: true })).toBe('busy: Stopping')
  })

  test('what it does now and what came of it, in a sentence', () => {
    expect(said({ state: 'writing', tries: [] })).toBe('It reads the repository and writes the description.')
    expect(said({ state: 'writing', tries: proposal().tries.slice(0, 1) })).toBe('It reads why the last try failed and writes the description again.')
    expect(said({ state: 'writing', waitsUntil: '2026-12-31T01:10:00.000Z' })).toBe('There was no answer. It is tried again: Today, 2:10.')
    expect(said({ state: 'building', build: build({ state: 'building', phase: 'steps', progress: { step: 1, of: 2 } }) })).toBe('Try 2 runs on a machine. Building, step 1 of 2')
    expect(said({ state: 'building', build: null, tries: [] })).toBe('Try 1 runs on a machine.')
    expect(said({ state: 'opening' })).toBe('The description works. The pull request is opened now.')
    expect(said({ state: 'building', stopping: true })).toBe('It stops as soon as the machine has answered.')
    expect(said({})).toContain('As soon as somebody merges it, the environment is added and built.')
    expect(said({ pullRequest: pr('merged') })).toBe('The pull request was merged. If this repository has no environment yet, add one.')
    expect(said({ pullRequest: pr('merged'), addedId: 'x' })).toBe('The pull request was merged, and the environment is there.')
    expect(said({ pullRequest: pr('closed') })).toBe('The pull request was closed without a merge, so nothing changed.')
    expect(said({ state: 'stopped' })).toContain('stopped')
    // over, and an old time to look again does not count
    expect(said({ waitsUntil: '2026-12-31T01:10:00.000Z' })).not.toContain('tried again')
    // a failure says why with its own words
    expect(said({ state: 'failed', failure: 'tries' })).toBe('')
  })

  test('every reason to end has words, and each try its result', () => {
    for (const failure of ENVIRONMENT_PROPOSAL_FAILURES) expect(say({ key: proposalFailure(failure) }).length).toBeGreaterThan(20)
    expect(new Set(ENVIRONMENT_PROPOSAL_FAILURES.map(proposalFailure)).size).toBe(ENVIRONMENT_PROPOSAL_FAILURES.length)
    expect((['building', 'good', 'failed', 'stopped'] as const).map(result => say(tryResult(result)))).toEqual(['building', 'worked', 'failed', 'stopped'])
  })

  test('it can be tried again when nothing of it is still to come', () => {
    const may = (over: Partial<EnvironmentProposalView>) => mayTryAgain(proposal(over))
    for (const state of ENVIRONMENT_PROPOSAL_STATES.filter(isActiveProposal)) expect(may({ state })).toBe(false)
    expect(may({ state: 'failed', failure: 'tries' })).toBe(true)
    expect(may({ state: 'failed', failure: 'nothing' })).toBe(false)
    expect(may({ state: 'stopped' })).toBe(true)
    expect(may({})).toBe(false)
    expect(may({ pullRequest: pr('merged') })).toBe(false)
    expect(may({ pullRequest: pr('closed') })).toBe(true)
    expect(may({ state: 'stopped', repository: { ...proposal().repository, removed: true } })).toBe(false)
  })

  test('it is called by its repository and its folder', () => {
    expect(proposalName(proposal())).toBe('acme/shop-demo')
    expect(proposalName(proposal({ folder: 'apps/shop' }))).toBe('acme/shop-demo · apps/shop')
  })
})

test('the one of the address stands open, else one that is worked on, else none', () => {
  const [over, active] = [proposal({ id: 'over' }), proposal({ id: 'active', state: 'writing' })]
  expect(openProposal([over, active], 'over')).toBe('over')
  expect(openProposal([over, active], null)).toBe('active')
  expect(openProposal([over], null)).toBeNull()
  // a link to one that is gone opens no other one in its place
  expect(openProposal([over, active], 'gone')).toBeNull()
})

test('the refusals in words, with the one of the same repository that is worked on', () => {
  const refused = (reason: string, details: object = {}) => proposalProblem(new PlatformApiError({ code: 'conflict', message: 'English for a log', status: 409, details: { reason, ...details }, routeId: 'environments.proposals.create' }))
  expect(refused('already_writing', { proposalId: 'p' })).toEqual({ key: 'web.settings.environments.write.problem.alreadyWriting', there: 'p' })
  expect(say(refused('too_many', { max: 3 }))).toContain('At most 3 descriptions are written at the same time.')
  expect(say(refused('too_many_today', { max: 30 }))).toBe('At most 30 descriptions are written in 24 hours.')
  for (const reason of ['plain_server', 'host_off', 'own_machines_only', 'no_model', 'over', 'active', 'not_supported']) expect(say(refused(reason)).length).toBeGreaterThan(15)
})
