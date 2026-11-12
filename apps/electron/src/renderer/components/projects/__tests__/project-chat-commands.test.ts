import { describe, expect, it } from 'bun:test'
import { PROJECT_COMMAND_NAMES } from '@nexgile/shared/threads/project-commands'
import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import { PROJECT_COMMAND_TEXT, commandMatches, projectChatMenu } from '../threads/project-chat-menu'
import { projectCommandAction } from '../workspace/project-chat-commands'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'

const file = (name: string, extra: Partial<SlashInvocation> = {}) => ({ name, kind: 'file', ...extra }) as SlashInvocation
const FILES = [file('deploy'), file('memory'), file('review'), file('old', { commandFile: { unused: { reason: 'builtin', by: 'x' } } } as unknown as Partial<SlashInvocation>)]
const ALL = { sideQuestions: true, commands: true }

describe('project chat / menu', () => {
  it('lists the built-ins first, then the command files not named like one', () => {
    const items = projectChatMenu('/', FILES, ALL)!
    expect(items.filter(i => i.kind === 'project').map(i => i.name)).toEqual([...PROJECT_COMMAND_NAMES])
    // /memory the file is hidden: the built-in wins; an unused file is never offered
    expect(items.filter(i => i.kind === 'file').map(i => i.name)).toEqual(['deploy', 'review'])
    expect(items.findIndex(i => i.kind === 'file')).toBe(PROJECT_COMMAND_NAMES.length)
  })

  it('narrows to what is typed and closes after a space', () => {
    expect(projectChatMenu('/go', FILES, ALL)!.map(i => i.name)).toEqual(['goal'])
    // A file whose name starts with it comes before a built-in that only contains it
    expect(projectChatMenu('/de', FILES, ALL)!.map(i => i.name)).toEqual(['deploy', 'model'])
    expect(projectChatMenu('/au', [file('audit')], ALL)!.map(i => i.name)).toEqual(['audit', 'pause'])
    expect(projectChatMenu('/s', [file('ship')], ALL)!.map(i => i.name).slice(0, 3)).toEqual(['skills', 'schedule', 'ship'])
    expect(projectChatMenu('/dep', FILES, ALL)!.map(i => i.name)).toEqual(['deploy'])
    expect(projectChatMenu('/goal ship', FILES, ALL)).toBeNull()
    expect(projectChatMenu('hi', FILES, ALL)).toBeNull()
  })

  it('offers only what the chat can run', () => {
    expect(projectChatMenu('/', FILES, { sideQuestions: true, commands: false })!.filter(i => i.kind === 'project').map(i => i.name)).toEqual(['btw'])
    expect(projectChatMenu('/b', FILES, { sideQuestions: false, commands: true })!.map(i => i.name)).toEqual(['batch', 'library', 'feedback'])
    expect(projectChatMenu('/bt', FILES, { sideQuestions: false, commands: true })).toEqual([])
  })

  it('commandMatches skips unused command files', () => {
    expect(commandMatches('/', FILES)!.map(c => c.name)).toEqual(['deploy', 'memory', 'review'])
    expect(commandMatches('/ol', FILES)).toEqual([])
  })

  it('every built-in has menu words in English', () => {
    const keys = en as Record<string, string>
    for (const name of PROJECT_COMMAND_NAMES) {
      const text = PROJECT_COMMAND_TEXT[name]
      expect(keys[text.description]).toBeString()
      if (text.hint) expect(keys[text.hint]).toBeString()
    }
  })
})

describe('project chat command actions', () => {
  it('/btw and /batch never run in the app', () => {
    expect(projectCommandAction('btw')).toBeNull()
    expect(projectCommandAction('batch')).toBeNull()
  })

  it('every other command opens something', () => {
    for (const name of PROJECT_COMMAND_NAMES) {
      if (name === 'btw' || name === 'batch') continue
      expect(projectCommandAction(name)).not.toBeNull()
    }
  })

  it('maps each to its settings section, panel or picker', () => {
    expect(projectCommandAction('goal')).toEqual({ kind: 'goal' })
    expect(projectCommandAction('context')).toEqual({ kind: 'context' })
    expect(projectCommandAction('model')).toEqual({ kind: 'picker', picker: 'profile' })
    expect(projectCommandAction('effort')).toEqual({ kind: 'picker', picker: 'effort' })
    expect(projectCommandAction('instructions')).toEqual({ kind: 'settings', section: 'memory' })
    expect(projectCommandAction('memory')).toEqual({ kind: 'settings', section: 'memory' })
    expect(projectCommandAction('usage')).toEqual({ kind: 'settings', section: 'usage' })
    expect(projectCommandAction('config')).toEqual({ kind: 'settings', section: 'general' })
    expect(projectCommandAction('environment')).toEqual({ kind: 'settings', section: 'environment' })
    expect(projectCommandAction('mcp')).toEqual({ kind: 'settings', section: 'tools' })
    expect(projectCommandAction('skills')).toEqual({ kind: 'settings', section: 'tools' })
    expect(projectCommandAction('approvals')).toEqual({ kind: 'settings', section: 'approvals' })
    expect(projectCommandAction('notifications')).toEqual({ kind: 'settings', section: 'notifications' })
    expect(projectCommandAction('threads')).toEqual({ kind: 'panel', panel: 'threads' })
    expect(projectCommandAction('library')).toEqual({ kind: 'panel', panel: 'library' })
    expect(projectCommandAction('schedule')).toEqual({ kind: 'panel', panel: 'schedules' })
    expect(projectCommandAction('rename')).toEqual({ kind: 'rename' })
    expect(projectCommandAction('pause')).toEqual({ kind: 'pause' })
    expect(projectCommandAction('plugin')).toEqual({ kind: 'plugins' })
    expect(projectCommandAction('feedback')).toEqual({ kind: 'feedback' })
  })
})
