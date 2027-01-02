import { describe, expect, it } from 'bun:test'
import {
  applyProjectThreadSettingsPatch,
  commandPatternMatches,
  DEFAULT_PROJECT_NOTIFICATIONS,
  ProjectThreadSettingsError,
  projectPrPollMinutes,
  projectThreadSettings,
  projectThreadsAtOnce,
  readStoredProjectThreadSettings,
  threadCommandList,
  threadCommandProblem,
  threadCommandsProblem,
  threadLanding,
  threadEditsApproved,
  threadModel,
  threadsRunInAutoMode,
  THREAD_APPROVAL_MAX_COMMANDS,
} from '../project-settings.ts'

describe('projectThreadSettings (THR-21)', () => {
  it('reads a project without thread settings as the reference defaults', () => {
    const settings = projectThreadSettings({})
    expect(settings).toEqual({
      threadsAtOnce: null,
      prPollMinutes: null,
      startPolicy: 'propose',
      verify: false,
      secondOpinion: false,
      offerInsights: false,
      keepAwake: true,
      // PRQ-10
      stackUpdate: 'merge',
      autoResolve: true,
      // ART-47: the coordinator's status board, off unless turned on
      statusBoard: false,
      landing: 'pr',
      landingPrompt: '',
      coordinator: { effort: 'low' },
      threads: {},
      approvals: {},
      notifications: DEFAULT_PROJECT_NOTIFICATIONS,
      issueThreads: { on: false },
      previewInPullRequest: false,
      baseBranch: null,
      branchNames: null,
      // MCH-2: the workspace's machine, unless somebody chose a machine for each thread
      worksOn: { own: false },
    })
    expect(threadsRunInAutoMode(settings.approvals)).toBe(true)
    expect(threadEditsApproved(settings.approvals)).toBe(true)
    expect(threadEditsApproved({ edits: false })).toBe(false)
  })

  it('THR-05: keeps a base branch by name and refuses one that is no branch name', () => {
    expect(projectThreadSettings({ threadSettings: { baseBranch: 'develop' } }).baseBranch).toBe('develop')
    expect(applyProjectThreadSettingsPatch({}, { baseBranch: 'release/2.0' }).baseBranch).toBe('release/2.0')
    for (const bad of ['-x', 'a b', 'a..b', 'x~1', '']) expect(() => applyProjectThreadSettingsPatch({}, { baseBranch: bad })).toThrow()
    expect(applyProjectThreadSettingsPatch({ baseBranch: 'develop' }, { baseBranch: null }).baseBranch).toBeUndefined()
  })

  it('MCH-2: keeps where threads work, with or without a size, and refuses a size that there is none of', () => {
    const chosen = applyProjectThreadSettingsPatch({}, { worksOn: { own: true, size: 'medium' } })
    expect(projectThreadSettings({ threadSettings: chosen }).worksOn).toEqual({ own: true, size: 'medium' })
    expect(applyProjectThreadSettingsPatch(chosen, { worksOn: { own: true } }).worksOn).toEqual({ own: true })
    expect(projectThreadSettings({ threadSettings: applyProjectThreadSettingsPatch(chosen, { worksOn: null }) }).worksOn).toEqual({ own: false })
    expect(() => applyProjectThreadSettingsPatch(chosen, { worksOn: { own: true, size: 'huge' } } as never)).toThrow()
    expect(projectThreadSettings({ threadSettings: { worksOn: { own: 'yes' } } } as never).worksOn).toEqual({ own: false })
  })

  it('keeps what the project chose and drops a field that is not valid', () => {
    const settings = projectThreadSettings({
      threadSettings: {
        verify: true,
        keepAwake: false,
        startPolicy: 'start',
        threadsAtOnce: 999, // out of range: dropped
        coordinator: { connection: 'anthropic', effort: 'high' },
        notifications: { threadTurns: true },
        landing: 'nonsense',
      },
    })
    expect(settings.verify).toBe(true)
    expect(settings.keepAwake).toBe(false)
    expect(settings.startPolicy).toBe('start')
    expect(settings.threadsAtOnce).toBeNull()
    expect(settings.coordinator).toEqual({ connection: 'anthropic', effort: 'high' })
    expect(settings.notifications).toEqual({ ...DEFAULT_PROJECT_NOTIFICATIONS, threadTurns: true })
    expect(settings.landing).toBe('pr')
  })

  it('reads landing from "Threads open pull requests on GitHub" until one is chosen', () => {
    expect(threadLanding({ threadsOpenPullRequests: false })).toBe('pr_when_asked')
    expect(threadLanding({ threadsOpenPullRequests: true })).toBe('pr')
    expect(threadLanding({ threadsOpenPullRequests: false, threadSettings: { landing: 'push_branch' } })).toBe('push_branch')
  })

  it('takes Threads at once from the project, else from Settings → Workstreams', () => {
    expect(projectThreadsAtOnce({}, 3)).toBe(3)
    expect(projectThreadsAtOnce({ threadSettings: { threadsAtOnce: 1 } }, 3)).toBe(1)
  })

  it('never throws on a broken stored value', () => {
    expect(readStoredProjectThreadSettings('nope')).toEqual({})
    expect(readStoredProjectThreadSettings(null)).toEqual({})
    expect(projectThreadSettings({ threadSettings: [1, 2] }).verify).toBe(false)
  })
})

describe('applyProjectThreadSettingsPatch', () => {
  const now = new Date('2026-11-10T12:00:00.000Z')

  it('merges a patch and puts a field back to its default with null', () => {
    const saved = applyProjectThreadSettingsPatch({ verify: true, keepAwake: false }, { secondOpinion: true, keepAwake: null }, now)
    expect(saved).toEqual({ verify: true, secondOpinion: true })
  })

  it('refuses an unknown field, an unknown choice and an out-of-range number', () => {
    expect(() => applyProjectThreadSettingsPatch({}, { nope: true })).toThrow(ProjectThreadSettingsError)
    expect(() => applyProjectThreadSettingsPatch({}, { startPolicy: 'later' })).toThrow(ProjectThreadSettingsError)
    expect(() => applyProjectThreadSettingsPatch({}, { threadsAtOnce: 0 })).toThrow(ProjectThreadSettingsError)
    expect(() => applyProjectThreadSettingsPatch({}, { notifications: { remindAfterMinutes: 5000 } })).toThrow(ProjectThreadSettingsError)
    expect(() => applyProjectThreadSettingsPatch({}, { coordinator: { effort: 'huge' } })).toThrow(ProjectThreadSettingsError)
    expect(() => applyProjectThreadSettingsPatch({}, 'verify')).toThrow(ProjectThreadSettingsError)
  })

  it('stamps when New issues start threads was turned on, keeps it, and forgets it when turned off', () => {
    const on = applyProjectThreadSettingsPatch({}, { issueThreads: { on: true, since: '1999-01-01T00:00:00.000Z' } }, now)
    expect(on.issueThreads).toEqual({ on: true, since: now.toISOString() })
    const labelled = applyProjectThreadSettingsPatch(on, { issueThreads: { on: true, label: 'threads' } }, new Date('2027-01-01T00:00:00.000Z'))
    expect(labelled.issueThreads).toEqual({ on: true, label: 'threads', since: now.toISOString() })
    const off = applyProjectThreadSettingsPatch(labelled, { issueThreads: { on: false, label: 'threads' } }, now)
    expect(off.issueThreads).toEqual({ on: false, label: 'threads' })
  })

  it('refuses an approval command that would cover a merge, a force-push or a branch deletion', () => {
    const tryCommands = (commands: string[]) => applyProjectThreadSettingsPatch({}, { approvals: { commands } })
    expect(tryCommands(['npm test', 'pnpm lint *']).approvals?.commands).toEqual(['npm test', 'pnpm lint *'])
    for (const bad of ['*', 'git *', 'git push *', 'gh pr *', 'git merge *', 'git pull']) {
      try {
        tryCommands(['npm test', bad])
        throw new Error(`accepted ${bad}`)
      } catch (error) {
        expect((error as ProjectThreadSettingsError).code).toBe('command_never_covered')
      }
    }
    const tooMany = Array.from({ length: THREAD_APPROVAL_MAX_COMMANDS + 1 }, (_, i) => `npm run task${i}`)
    expect(() => tryCommands(tooMany)).toThrow(/up to/)
  })
})

describe('Thread approvals commands', () => {
  it('matches patterns the way permission rules do', () => {
    expect(commandPatternMatches('git status', 'git status *')).toBe(true)
    expect(commandPatternMatches('git status --short', 'git status *')).toBe(true)
    expect(commandPatternMatches('npm test', 'npm test')).toBe(true)
    expect(commandPatternMatches('npm testing', 'npm test')).toBe(false)
    expect(commandPatternMatches('git push origin main', 'git push origin ?ain')).toBe(true)
    // A pattern built to backtrack is simply false, and fast.
    const started = Date.now()
    expect(commandPatternMatches('a'.repeat(40) + 'b', '*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*c')).toBe(false)
    expect(Date.now() - started).toBeLessThan(200)
  })

  it('reads the list as typed: one per line, no blanks or repeats', () => {
    expect(threadCommandList('npm test\n\n  pnpm lint *  \nnpm test\r\n')).toEqual(['npm test', 'pnpm lint *'])
  })

  it('says which line cannot be listed and why', () => {
    expect(threadCommandProblem('npm test')).toBeUndefined()
    expect(threadCommandProblem('git push *')).toBe('neverCovered')
    expect(threadCommandProblem('x'.repeat(301))).toBe('tooLong')
    expect(threadCommandsProblem(['npm test', 'git *'])).toEqual({ entry: 'git *', problem: 'neverCovered' })
  })
})

describe('Check pull requests every (THR-16)', () => {
  it('is the project\'s own minutes, else the app\'s, and only a whole number in range is saved', () => {
    expect(projectPrPollMinutes({}, 2)).toBe(2)
    expect(projectPrPollMinutes({ threadSettings: { prPollMinutes: 15 } }, 2)).toBe(15)
    expect(projectThreadSettings({ threadSettings: { prPollMinutes: 15 } }).prPollMinutes).toBe(15)
    expect(applyProjectThreadSettingsPatch({}, { prPollMinutes: 5 })).toEqual({ prPollMinutes: 5 })
    expect(applyProjectThreadSettingsPatch({ prPollMinutes: 5 }, { prPollMinutes: null })).toEqual({})
    expect(() => applyProjectThreadSettingsPatch({}, { prPollMinutes: 0 })).toThrow()
    expect(() => applyProjectThreadSettingsPatch({}, { prPollMinutes: 61 })).toThrow()
    // A bad stored value reads as the app's.
    expect(projectPrPollMinutes({ threadSettings: { prPollMinutes: 'x' } }, 3)).toBe(3)
  })
})

// The project chat's model chip (the chat's model picker) saves a model with its connection.
describe('a chosen model (profile model)', () => {
  it('is kept in the coordinator and threads profiles', () => {
    const settings = projectThreadSettings({ threadSettings: { coordinator: { connection: 'codex', model: 'pi/gpt-6-astra', effort: 'low' }, threads: { connection: 'codex', model: 'pi/gpt-5.5' } } } as never)
    expect(settings.coordinator).toEqual({ connection: 'codex', model: 'pi/gpt-6-astra', effort: 'low' })
    expect(settings.threads).toMatchObject({ connection: 'codex', model: 'pi/gpt-5.5' })
  })

  it("starts a thread on its own model, else on the project's when it chose no connection", () => {
    const project = { connection: 'codex', model: 'pi/gpt-5.5' }
    expect(threadModel({ connection: 'deepseek', model: 'deepseek-v4' }, project)).toBe('deepseek-v4')
    // Its own connection without a model: that connection's default, not the project's model
    expect(threadModel({ connection: 'deepseek' }, project)).toBeUndefined()
    // Only an effort of its own: the project's profile and model
    expect(threadModel({ effort: 'high' }, project)).toBe('pi/gpt-5.5')
    expect(threadModel(undefined, project)).toBe('pi/gpt-5.5')
    // A project model without its connection goes nowhere
    expect(threadModel(undefined, { model: 'pi/gpt-5.5' })).toBeUndefined()
  })
})
