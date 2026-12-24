import { describe, expect, it } from 'bun:test'
import { buildProjectScheduleMatcher, buildScheduleMatcher, validateProjectScheduleInput } from './project-schedules.ts'
import { AutomationMatcherSchema } from './schemas.ts'
import { PromptHandler } from './handlers/prompt-handler.ts'
import type { PendingPrompt } from './types.ts'

describe('buildProjectScheduleMatcher', () => {
  it('builds a SchedulerTick entry bound to the project, which the config schema accepts', () => {
    const matcher = buildProjectScheduleMatcher(
      { projectId: 'proj_1', name: '  Daily triage ', prompt: ' Triage new issues ', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' },
      'abc123',
    )
    expect(matcher).toEqual({
      id: 'abc123',
      name: 'Daily triage',
      cron: '0 9 * * 1-5',
      timezone: 'Europe/Berlin',
      projectId: 'proj_1',
      actions: [{ type: 'prompt', prompt: 'Triage new issues' }],
    })
    expect(AutomationMatcherSchema.safeParse(matcher).success).toBe(true)
  })

  it('leaves out an empty name and timezone', () => {
    expect(buildProjectScheduleMatcher({ projectId: 'p', name: ' ', prompt: 'x', cron: '*/15 * * * *' }, 'id1'))
      .toEqual({ id: 'id1', cron: '*/15 * * * *', projectId: 'p', actions: [{ type: 'prompt', prompt: 'x' }] })
  })
})

describe('validateProjectScheduleInput', () => {
  it('rejects a missing project, an empty prompt, a bad cron and an unknown time zone', () => {
    expect(() => validateProjectScheduleInput({ projectId: '', prompt: 'x', cron: '* * * * *' })).toThrow('needs a project')
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: '  ', cron: '* * * * *' })).toThrow('Describe what the task should do')
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '0 9 * *' })).toThrow('5-field')
    // 31 February: it would stand in the list and never run; 29 February comes in a leap year
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '0 0 31 2 *' })).toThrow('never runs')
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '0 0 29 2 *' })).not.toThrow()
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '61 9 * * *' })).toThrow('Invalid schedule')
    expect(() => validateProjectScheduleInput({ projectId: 'p', prompt: 'x', cron: '0 9 * * *', timezone: 'Mars/Base' })).toThrow('Unknown time zone')
  })
})

describe('project schedules at run time', () => {
  it('carry the project to the session the prompt starts', async () => {
    const delivered: PendingPrompt[] = []
    const matcher = buildProjectScheduleMatcher({ projectId: 'proj_1', prompt: 'Summarize', cron: '* * * * *' }, 'm1')
    const unbound = { cron: '* * * * *', actions: [{ type: 'prompt' as const, prompt: 'Workspace task' }] }
    const handler = new PromptHandler(
      { workspaceId: 'ws', workspaceRootPath: '/tmp/ws', onPromptsReady: (prompts) => delivered.push(...prompts) },
      { getMatchersForEvent: () => [matcher, unbound] } as never,
    )
    await (handler as unknown as { handleEvent(event: string, payload: unknown): Promise<void> })
      .handleEvent('SchedulerTick', { workspaceId: 'ws', timestamp: Date.now() })
    expect(delivered.map(p => ({ prompt: p.prompt, projectId: p.projectId }))).toEqual([
      { prompt: 'Summarize', projectId: 'proj_1' },
      { prompt: 'Workspace task', projectId: undefined },
    ])
  })
})

describe('buildScheduleMatcher (COW-02)', () => {
  it('builds a workspace scheduled task when there is no project', () => {
    const matcher = buildScheduleMatcher({ prompt: 'Summarise new issues', cron: '0 9 * * 1-5' }, 'ws0001')
    expect(matcher).toEqual({ id: 'ws0001', cron: '0 9 * * 1-5', actions: [{ type: 'prompt', prompt: 'Summarise new issues' }] })
    expect(AutomationMatcherSchema.safeParse(matcher).success).toBe(true)
  })

  it('keeps Auto when it was picked, and refuses a mode that would ask or that checks nothing', () => {
    const matcher = buildScheduleMatcher({ prompt: 'x', cron: '0 9 * * *', permissionMode: 'guarded' }, 'ws0002')
    expect(matcher.permissionMode).toBe('guarded')
    expect(AutomationMatcherSchema.safeParse(matcher).success).toBe(true)
    expect(buildScheduleMatcher({ prompt: 'x', cron: '0 9 * * *', permissionMode: 'safe' }, 'ws0003')).not.toHaveProperty('permissionMode')
    for (const mode of ['ask', 'accept-edits', 'allow-all', 7]) {
      expect(() => buildScheduleMatcher({ prompt: 'x', cron: '0 9 * * *', permissionMode: mode as never }, 'bad')).toThrow('Plan or in Auto')
    }
  })

  it('keeps the project when one is given and still validates the schedule', () => {
    expect(buildScheduleMatcher({ projectId: 'proj_1', prompt: 'x', cron: '0 9 * * *' }, 'p1').projectId).toBe('proj_1')
    expect(() => buildScheduleMatcher({ prompt: 'x', cron: '61 9 * * *' }, 'bad')).toThrow('Invalid schedule')
    expect(() => buildScheduleMatcher({ prompt: '  ', cron: '0 9 * * *' }, 'bad')).toThrow('Describe what the task should do')
  })
})
