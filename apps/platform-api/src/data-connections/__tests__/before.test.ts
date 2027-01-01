/** A workspace goes on with the runner that it started with, for days after the platform was updated: what the platform says to it must be something that it can read. */
import { DATA_REASONS, DATA_STATES } from '@nexgile/platform-client'
import { describe, expect, test } from 'bun:test'
import { forRunner, stateForRunner } from '../runner-routes.ts'

/** What the first runner that asks databases can read. It is out, so nothing is ever added here. */
const REASONS = ['not_read', 'several', 'writes', 'hidden_column', 'no_table', 'no_column', 'function', 'unknown_part', 'too_long', 'bytes', 'day', 'no_estimate', 'not_ready', 'look_at_view', 'lost_rule', 'too_many_at_once', 'not_reachable', 'sign_in', 'no_right', 'database', 'time', 'too_large', 'connection_lost', 'stopped']
const STATES = ['checking', 'choose', 'ready', 'failing', 'paused']

describe('a runner of before', () => {
  test('hears each reason as one that it knows, with the sentence of today', () => {
    for (const reason of DATA_REASONS) {
      const told = forRunner({ reason, message: 'All questions to this source together have used up what it may work in an hour.' })
      expect(REASONS, `${reason}: say in AS_BEFORE what it was before`).toContain(told.reason!)
      expect(told.message).toStartWith('All questions')
      if (REASONS.includes(reason)) expect(told.reason).toBe(reason)
    }
    expect(forRunner({ reason: null })).toEqual({ reason: null })
  })

  test('and each state of a connection', () => {
    for (const state of DATA_STATES) expect(STATES).toContain(stateForRunner(state))
    expect(stateForRunner('ready')).toBe('ready')
  })
})
