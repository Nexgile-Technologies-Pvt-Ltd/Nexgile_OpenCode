/**
 * WEB-04 step 11: the label keys later issues keep. Every PLT-07 state, failure reason and RUN-03 checkout state and
 * error code has its words in en.json; a reason or code this build does not know gets the generic words.
 */
import { describe, expect, test } from 'bun:test'
import { WORKSPACE_FAILURE_REASONS, WORKSPACE_STATES } from '@nexgile/platform-client'
import type { CloudRepositoryErrorCode, CloudRepositoryState } from '@nexgile/shared/protocol'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import {
  isPassingState,
  PASSING_STATES,
  REPOSITORY_ERROR_KEYS,
  REPOSITORY_ERROR_UNKNOWN_KEY,
  REPOSITORY_STATE_KEYS,
  repositoryErrorKey,
  SILENT_REASONS,
  WORKSPACE_ERROR_KEYS,
  WORKSPACE_ERROR_UNKNOWN_KEY,
  WORKSPACE_REASON_KEYS,
  WORKSPACE_STATE_KEYS,
  workspaceErrorKey,
  workspaceReasonKey,
} from '../state-labels'

const words = en as Record<string, string>

/** RUN-03's lists (the protocol has them as types only; the Records below must name each one). */
const CLOUD_REPOSITORY_STATES: CloudRepositoryState[] = ['cloning', 'ready', 'failed', 'disconnected']
const CLOUD_REPOSITORY_ERROR_CODES: CloudRepositoryErrorCode[] = ['not_connected', 'invalid_repository', 'auth_failed', 'clone_timeout', 'disk_full', 'platform_unavailable', 'git_error']

function expectWords(key: string) {
  expect(words[key], key).toBeString()
  expect(words[key]!.length, key).toBeGreaterThan(0)
}

describe('workspace states', () => {
  test('every PLT-07 state has cloud.workspace.state.<state> with words', () => {
    for (const state of WORKSPACE_STATES) {
      expect(WORKSPACE_STATE_KEYS[state]).toBe(`cloud.workspace.state.${state}`)
      expectWords(WORKSPACE_STATE_KEYS[state])
    }
  })

  test('the passing states are pending, provisioning, starting, stopping and deleting', () => {
    expect([...PASSING_STATES].sort()).toEqual(['deleting', 'pending', 'provisioning', 'starting', 'stopping'])
    expect(WORKSPACE_STATES.filter(isPassingState).sort()).toEqual(['deleting', 'pending', 'provisioning', 'starting', 'stopping'])
  })
})

describe('failure reasons', () => {
  test('every reason of WORKSPACE_FAILURE_REASONS has cloud.workspace.error.<reason>', () => {
    for (const reason of WORKSPACE_FAILURE_REASONS) {
      expect(workspaceErrorKey(reason)).toBe(`cloud.workspace.error.${reason}`)
      expectWords(WORKSPACE_ERROR_KEYS[reason])
    }
    expectWords(WORKSPACE_ERROR_UNKNOWN_KEY)
  })

  test('an unknown reason, none, or a prototype name gets the generic words', () => {
    for (const reason of [null, 'meteor_strike', '', 'constructor', '__proto__', 'toString']) {
      expect(workspaceErrorKey(reason)).toBe(WORKSPACE_ERROR_UNKNOWN_KEY)
    }
  })
})

describe('stop reasons', () => {
  test("PLT-07's and OPS-13's stop reasons other than a person's stop have a note on a stopped workspace", () => {
    for (const reason of ['idle', 'quota', 'repository_removed', 'owner_left', 'owner_changed', 'suspended'] as const) {
      expect(workspaceReasonKey('stopped', reason)).toBe(`cloud.workspace.reason.${reason}`)
      expectWords(WORKSPACE_REASON_KEYS[reason])
    }
  })

  test('no note for ordinary reasons, unknown ones, none, or a workspace that is not stopped', () => {
    for (const reason of SILENT_REASONS) expect(workspaceReasonKey('stopped', reason)).toBeNull()
    expect(workspaceReasonKey('stopped', null)).toBeNull()
    expect(workspaceReasonKey('stopped', 'something_new')).toBeNull()
    expect(workspaceReasonKey('stopped', 'constructor')).toBeNull()
    expect(workspaceReasonKey('running', 'idle')).toBeNull()
    expect(workspaceReasonKey('failed', 'quota')).toBeNull()
  })
})

describe('repository checkouts (RUN-03)', () => {
  test('the label tables name exactly RUN-03\'s states and codes', () => {
    expect(Object.keys(REPOSITORY_STATE_KEYS).sort()).toEqual([...CLOUD_REPOSITORY_STATES].sort())
    expect(Object.keys(REPOSITORY_ERROR_KEYS).sort()).toEqual([...CLOUD_REPOSITORY_ERROR_CODES].sort())
  })

  test('every checkout state and error code has its words', () => {
    for (const state of CLOUD_REPOSITORY_STATES) expectWords(REPOSITORY_STATE_KEYS[state])
    for (const code of CLOUD_REPOSITORY_ERROR_CODES) {
      expect(repositoryErrorKey(code)).toBe(REPOSITORY_ERROR_KEYS[code])
      expectWords(REPOSITORY_ERROR_KEYS[code])
    }
    expectWords(REPOSITORY_ERROR_UNKNOWN_KEY)
  })

  test('an unknown code, none, or a prototype name gets the generic words', () => {
    for (const code of [undefined, 'new_code', '', 'constructor', 'hasOwnProperty']) expect(repositoryErrorKey(code)).toBe(REPOSITORY_ERROR_UNKNOWN_KEY)
  })
})
