/**
 * Terminal command timeout (KR-44): the Bash `timeout` cap both backends apply in PreToolUse,
 * the setting's stored values, and what the agent is told. Also checks, against the real Pi
 * `bash` tool, that a capped command is killed and reported in the form the notes look for.
 */
import { describe, expect, it } from 'bun:test'
import { createBashToolDefinition } from '@earendil-works/pi-coding-agent'
import {
  addCommandTimeoutNote,
  appliedCommandTimeout,
  DEFAULT_COMMAND_TIMEOUT_SECONDS,
  MAX_COMMAND_TIMEOUT_SECONDS,
  applyCommandTimeout,
  commandTimeoutContext,
  commandTimeoutNote,
  formatCommandTimeout,
  isCommandTimeoutMessage,
  isValidCommandTimeoutSeconds,
  resolveCommandTimeoutSeconds,
} from '../command-timeout.ts'

describe('resolveCommandTimeoutSeconds', () => {
  it('uses the stored seconds, null for off (0), and the 2-minute default otherwise', () => {
    expect(DEFAULT_COMMAND_TIMEOUT_SECONDS).toBe(120)
    expect(resolveCommandTimeoutSeconds(undefined)).toBe(120)
    expect(resolveCommandTimeoutSeconds(3)).toBe(3)
    expect(resolveCommandTimeoutSeconds(600)).toBe(600)
    expect(resolveCommandTimeoutSeconds(0)).toBeNull()
    for (const bad of [-1, 601, 2.5, '30', null, NaN]) expect(resolveCommandTimeoutSeconds(bad)).toBe(120)
  })

  it('accepts whole seconds from 1 to the Claude foreground maximum', () => {
    expect(MAX_COMMAND_TIMEOUT_SECONDS).toBe(600)
    expect([1, 90, 600].every(isValidCommandTimeoutSeconds)).toBe(true)
    expect([0, 601, 1.5, '90', null].some(isValidCommandTimeoutSeconds)).toBe(false)
  })
})

describe('applyCommandTimeout', () => {
  const claude = commandTimeoutContext(120, 'ms')
  const pi = commandTimeoutContext(120, 'seconds')

  it('sets the limit when the agent asked for no timeout, in each backend unit', () => {
    expect(applyCommandTimeout('Bash', { command: 'sleep 30' }, claude)).toEqual({ modified: true, input: { command: 'sleep 30', timeout: 120_000 } })
    expect(applyCommandTimeout('Bash', { command: 'sleep 30' }, pi)).toEqual({ modified: true, input: { command: 'sleep 30', timeout: 120 } })
  })

  it('caps a longer timeout and keeps a shorter one', () => {
    expect(applyCommandTimeout('Bash', { command: 'make', timeout: 600_000 }, claude).input.timeout).toBe(120_000)
    expect(applyCommandTimeout('Bash', { command: 'make', timeout: 900 }, pi).input.timeout).toBe(120)
    const shorter = { command: 'make', timeout: 5_000 }
    expect(applyCommandTimeout('Bash', shorter, claude)).toEqual({ modified: false, input: shorter })
    expect(applyCommandTimeout('Bash', { command: 'make', timeout: 120 }, pi).modified).toBe(false)
  })

  it('replaces a timeout that is not a positive number', () => {
    for (const timeout of [0, -5, '30', null, Number.POSITIVE_INFINITY]) {
      expect(applyCommandTimeout('Bash', { command: 'ls', timeout }, pi).input.timeout).toBe(120)
    }
  })

  it('leaves background commands, other tools and the switched-off setting alone', () => {
    const background = { command: 'npm run dev', run_in_background: true }
    expect(applyCommandTimeout('Bash', background, claude)).toEqual({ modified: false, input: background })
    expect(applyCommandTimeout('Monitor', { command: 'tail -f log' }, claude).modified).toBe(false)
    expect(applyCommandTimeout('Read', { file_path: '/a' }, claude).modified).toBe(false)
    expect(commandTimeoutContext(null, 'ms')).toBeUndefined()
    expect(applyCommandTimeout('Bash', { command: 'ls' }, undefined).modified).toBe(false)
  })
})

describe('what the agent is told', () => {
  it('formats the limit in words', () => {
    expect(formatCommandTimeout(1)).toBe('1 second')
    expect(formatCommandTimeout(3)).toBe('3 seconds')
    expect(formatCommandTimeout(60)).toBe('1 minute')
    expect(formatCommandTimeout(120)).toBe('2 minutes')
    expect(formatCommandTimeout(90)).toBe('90 seconds')
  })

  it('says the command timed out, was stopped, and how to get more time', () => {
    const pi = commandTimeoutNote(3)
    expect(pi).toContain('timed out')
    expect(pi).toContain('3 seconds')
    expect(pi).toContain('no longer running')
    expect(pi).not.toContain('run_in_background')
    // a build of the cloud has nobody beside it who raises the limit (#1111)
    expect(pi).toContain('dev_server')
    const claude = commandTimeoutNote(120, { stoppedBackgroundTaskId: 'b123', canRunInBackground: true })
    expect(claude).toContain('2 minutes')
    expect(claude).toContain('b123')
    expect(claude).toContain('run_in_background')
  })

  it('recognises both backends\' timeout messages', () => {
    expect(isCommandTimeoutMessage('partial output\n\nCommand timed out after 3 seconds')).toBe(true)
    expect(isCommandTimeoutMessage('Command timed out after 2m 0s')).toBe(true)
    expect(isCommandTimeoutMessage('exit code 1')).toBe(false)
  })
})

describe('Pi: note on the bash timeout error', () => {
  it('knows when the app set or lowered the timeout', () => {
    expect(appliedCommandTimeout('Bash', { command: 'x' }, { command: 'x', timeout: 3 })).toBe(3)
    expect(appliedCommandTimeout('Bash', { command: 'x', timeout: 900 }, { command: 'x', timeout: 120 })).toBe(120)
    expect(appliedCommandTimeout('Bash', { command: 'x', timeout: 2 }, { command: 'x', timeout: 2 })).toBeUndefined()
    expect(appliedCommandTimeout('Bash', { command: 'x' }, { command: 'x' })).toBeUndefined()
    expect(appliedCommandTimeout('Read', { path: 'x' }, { path: 'x', timeout: 3 })).toBeUndefined()
  })

  it('appends the note only to a timeout the app caused', () => {
    const timedOut = () => new Error('out\n\nCommand timed out after 3 seconds')
    expect((addCommandTimeoutNote(timedOut(), 3) as Error).message).toContain('Settings > AI > Terminal commands')
    expect((addCommandTimeoutNote(timedOut(), undefined) as Error).message).toBe('out\n\nCommand timed out after 3 seconds')
    expect((addCommandTimeoutNote(new Error('exit code 1'), 3) as Error).message).toBe('exit code 1')
  })
})

describe('Pi bash tool with the capped timeout', () => {
  it('kills the command at the timeout and reports it in the form the note looks for', async () => {
    const tool = createBashToolDefinition(process.cwd())
    const { input } = applyCommandTimeout('Bash', { command: 'sleep 30; echo finished' }, commandTimeoutContext(1, 'seconds'))
    const started = Date.now()
    let message = ''
    try {
      await tool.execute('call-1', input as { command: string; timeout?: number }, undefined, undefined, undefined as never)
    } catch (error) {
      message = (error as Error).message
    }
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(message).toContain('Command timed out after 1 seconds')
    expect(message).not.toContain('finished')
    expect(isCommandTimeoutMessage(message)).toBe(true)
  }, 20_000)
})
