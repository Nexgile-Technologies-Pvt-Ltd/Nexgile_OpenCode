import { describe, expect, it } from 'bun:test'
import {
  BATCH_COMMAND_RULE,
  PROJECT_COMMAND_NAMES,
  PROJECT_COMMANDS,
  isLocalProjectCommand,
  parseGoalCommand,
  parseProjectCommand,
  projectCommandMatches,
  projectCommandNamed,
} from '../project-commands'
import { COORDINATOR_PROMPT } from '../../modes/prompts/coordinator-prompt'

describe('project chat commands', () => {
  it('lists every name once, in menu order, with /btw, /goal and /batch first', () => {
    expect(PROJECT_COMMANDS.map(c => c.name)).toEqual([...PROJECT_COMMAND_NAMES])
    expect(new Set(PROJECT_COMMAND_NAMES).size).toBe(PROJECT_COMMAND_NAMES.length)
    expect(PROJECT_COMMANDS.slice(0, 3).map(c => c.name)).toEqual(['btw', 'goal', 'batch'])
  })

  it('only /batch is sent to the coordinator, and it needs words', () => {
    expect(PROJECT_COMMANDS.filter(c => c.sends).map(c => c.name)).toEqual(['batch'])
    expect(projectCommandNamed('batch')?.takes).toBe('required')
    expect(projectCommandNamed('goal')?.takes).toBe('optional')
    expect(projectCommandNamed('memory')?.takes).toBe('none')
  })

  it('finds a command by any case', () => {
    expect(projectCommandNamed('GOAL')?.name).toBe('goal')
    expect(projectCommandNamed('nope')).toBeUndefined()
  })

  describe('projectCommandMatches', () => {
    it('offers every command for a bare slash', () => {
      expect(projectCommandMatches('/')?.length).toBe(PROJECT_COMMANDS.length)
    })
    it('puts names starting with what is typed before names containing it', () => {
      expect(projectCommandMatches('/s')?.map(c => c.name).slice(0, 2)).toEqual(['skills', 'schedule'])
      const names = projectCommandMatches('/at')!.map(c => c.name)
      expect(names).toEqual(['batch', 'notifications'])
    })
    it('closes once a space is typed or the text is no command', () => {
      expect(projectCommandMatches('/goal ')).toBeNull()
      expect(projectCommandMatches('hello')).toBeNull()
      expect(projectCommandMatches('/zzz')).toEqual([])
    })
  })

  describe('parseProjectCommand', () => {
    it('reads the command and its trimmed words', () => {
      const parsed = parseProjectCommand('  /Goal   Ship the beta  ')
      expect(parsed?.command.name).toBe('goal')
      expect(parsed?.args).toBe('Ship the beta')
      expect(parseProjectCommand('/batch add\nlogging')?.args).toBe('add\nlogging')
      expect(parseProjectCommand('/memory')?.args).toBe('')
    })
    it('is no command for another name, a partial name, or text first', () => {
      expect(parseProjectCommand('/deploy now')).toBeUndefined()
      expect(parseProjectCommand('/goals')).toBeUndefined()
      expect(parseProjectCommand('please /goal x')).toBeUndefined()
    })
  })

  it('isLocalProjectCommand: every command but /batch and /goal <condition> runs in the app', () => {
    // `/goal <condition>` is sent: the server starts a thread that works until it is met (MSH-09)
    expect(isLocalProjectCommand('/goal ship it')).toBe(false)
    expect(isLocalProjectCommand('/goal')).toBe(true)
    expect(isLocalProjectCommand('/goal clear')).toBe(true)
    expect(isLocalProjectCommand('/usage')).toBe(true)
    expect(isLocalProjectCommand('/batch split the API')).toBe(false)
    expect(isLocalProjectCommand('/deploy')).toBe(false)
    expect(isLocalProjectCommand('what is /usage?')).toBe(false)
  })

  it("parseGoalCommand: show, clear (with Claude Code's aliases) or set", () => {
    expect(parseGoalCommand('')).toEqual({ kind: 'show' })
    expect(parseGoalCommand('  ')).toEqual({ kind: 'show' })
    expect(parseGoalCommand('CLEAR')).toEqual({ kind: 'clear' })
    for (const word of ['stop', 'off', 'reset', 'none', 'cancel']) expect(parseGoalCommand(word)).toEqual({ kind: 'clear' })
    // The condition is kept as typed (several lines are one condition)
    expect(parseGoalCommand(' Ship the\nbeta ')).toEqual({ kind: 'set', goal: 'Ship the\nbeta' })
    expect(parseGoalCommand('clear the backlog')).toEqual({ kind: 'set', goal: 'clear the backlog' })
  })

  it('/batch asks for a plan of parallel threads, through tools the coordinator has', () => {
    expect(BATCH_COMMAND_RULE).toContain('plan_threads')
    expect(BATCH_COMMAND_RULE).toContain('operation "post"')
    expect(COORDINATOR_PROMPT).toContain('plan_threads')
    expect(COORDINATOR_PROMPT).toContain('ROUTING')
  })
})
