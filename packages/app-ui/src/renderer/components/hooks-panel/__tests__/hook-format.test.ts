import { describe, expect, it } from 'bun:test'
import { HOOK_TRIGGERS } from '@nexgile/shared/hooks/types'
import { confirmOptionValue, confirmOptionsText, hookActionTypeName, hookEventLabel, hookFileOpens, hookMatcherRest, hookCommandHint, hookTriggerHint, loadedHookMatcherText, parseConfirmOptionsField, triggerTakesMatcher } from '../hook-format'

describe('confirm options field (E7-5)', () => {
  it('parses labels, Label=value pairs and drops duplicates', () => {
    expect(parseConfirmOptionsField('')).toEqual([])
    expect(parseConfirmOptionsField('Unit tests=unit, All tests ,  , Lint=lint, Again=unit')).toEqual([
      { label: 'Unit tests', value: 'unit' },
      { label: 'All tests', value: 'all-tests' },
      { label: 'Lint', value: 'lint' },
    ])
    expect(parseConfirmOptionsField('Deploy=env=prod')).toEqual([{ label: 'Deploy', value: 'env=prod' }])
  })

  it('round-trips through the one-line text', () => {
    const options = [{ label: 'Unit tests', value: 'unit' }, { label: 'All tests', value: 'all-tests' }]
    expect(confirmOptionsText(options)).toBe('Unit tests=unit, All tests')
    expect(parseConfirmOptionsField(confirmOptionsText(options))).toEqual(options)
    expect(confirmOptionValue('  Ship it! ')).toBe('ship-it')
  })
})

describe('spec task triggers (E7-4)', () => {
  it('take spec name matchers and explain themselves', () => {
    expect(triggerTakesMatcher('preTaskExecution')).toBe('spec')
    expect(triggerTakesMatcher('postTaskExecution')).toBe('spec')
    expect(triggerTakesMatcher('fileSave')).toBe('file')
    expect(triggerTakesMatcher('agentStop')).toBeNull()
    const t = ((key: string) => key) as never
    expect(hookTriggerHint(t, 'preTaskExecution', true)).toBe('hooks.form.preTaskHint')
    expect(hookTriggerHint(t, 'postTaskExecution', false)).toBe('hooks.form.postTaskHint')
    expect(hookTriggerHint(t, 'preToolUse', true)).toBe('hooks.form.blockingHint')
    expect(hookTriggerHint(t, 'agentStop', false)).toBeUndefined()
  })
})

describe('the command field', () => {
  it('says how a command hands the agent text, on the events that do', () => {
    const t = ((key: string, values?: { answer: string }) => `${key} ${values?.answer}`) as never
    expect(hookCommandHint(t, 'promptSubmit')).toBe('hooks.form.commandOutputHint {"agentContext": "…"}')
    expect(hookCommandHint(t, 'postToolUse')).toContain('agentContext')
    expect(hookCommandHint(t, 'fileSave')).toBeUndefined()
    expect(hookCommandHint(t, 'manual')).toBeUndefined()
  })
})

describe('file events (E7-3)', () => {
  it('say that they run for the files the agent changes, not for the person\'s own edits', () => {
    const t = ((key: string) => key) as never
    for (const trigger of ['fileCreate', 'fileSave', 'fileDelete'] as const) expect(hookTriggerHint(t, trigger, false)).toBe('hooks.form.fileEventHint')
  })
})

describe('hook vocabulary (NAM-03)', () => {
  it('names each trigger by its hooks.json event', () => {
    expect(hookEventLabel('promptSubmit')).toBe('UserPromptSubmit')
    expect(hookEventLabel('agentStop')).toBe('Stop')
    expect(hookEventLabel('sessionStart')).toBe('TaskStart')
    expect(hookEventLabel('preToolUse')).toBe('PreToolUse')
    expect(hookEventLabel('fileSave')).toBe('PostFileSave')
    // OpenCode extensions keep their names
    expect(hookEventLabel('preTaskExecution')).toBe('preTaskExecution')
    expect(hookEventLabel('manual')).toBe('manual')
    // Every trigger of the form has one, and no two share it
    const events = HOOK_TRIGGERS.map(hookEventLabel)
    expect(events.every(Boolean)).toBe(true)
    expect(new Set(events).size).toBe(events.length)
  })

  it('names actions as hooks.json types', () => {
    expect(hookActionTypeName('shell')).toBe('command')
    expect(hookActionTypeName('agent')).toBe('agent')
  })
})

describe('the file of a hook', () => {
  it('opens wherever the app runs on the computer of the person', () => {
    expect((['project', 'global', 'automation'] as const).map(scope => hookFileOpens(scope, false))).toEqual([true, true, true])
  })

  it('opens in a cloud workspace only when it is in the folder: the runner refuses its own settings files', () => {
    expect((['project', 'global', 'automation'] as const).map(scope => hookFileOpens(scope, true))).toEqual([true, false, false])
  })
})

describe('what a hook waits for', () => {
  const t = ((key: string, values?: Record<string, string>) => `${key.split('.').pop()} ${Object.values(values ?? {}).join()}`.trim()) as never
  const loaded = (trigger: string, matcher: object, form?: string) => ({ hook: { trigger, ...(form ? { matcher: form } : {}) }, entry: { matcher } }) as never

  it('names the paths, the left out tools and the modes that the form has no field for', () => {
    // "Protos are frozen", PreToolUse for `**/*.proto`, read "Matcher: Everything"
    expect(loadedHookMatcherText(t, loaded('preToolUse', { paths: ['**/*.proto'] }))).toBe('**/*.proto')
    expect(loadedHookMatcherText(t, loaded('preToolUse', { tools: ['Edit'], paths: ['a/**', 'b/**'], excludeTools: ['Bash'], modes: ['plan'] }, 'Edit')))
      .toBe('Edit · a/**, b/** · matchNotTools Bash · matchModes plan')
    expect(hookMatcherRest(t, loaded('agentStop', { modes: ['auto'] }))).toEqual(['matchModes auto'])
  })

  it('does not repeat the form\'s own field, nor the "new" that Session Start always has', () => {
    expect(loadedHookMatcherText(t, loaded('fileSave', { paths: ['**/*.py'] }, '**/*.py'))).toBe('**/*.py')
    expect(hookMatcherRest(t, loaded('sessionStart', { subjects: ['new'] }))).toEqual([])
    expect(loadedHookMatcherText(t, loaded('preToolUse', {}))).toBe('')
  })
})
