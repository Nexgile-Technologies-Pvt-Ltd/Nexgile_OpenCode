import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { loadSkillIcon } from '../icon-cache'

const originalWindow = globalThis.window
let asked: string[] = []

beforeEach(() => {
  asked = []
  ;(globalThis as unknown as { window: unknown }).window = {
    electronAPI: {
      readWorkspaceImage: async (_workspaceId: string, path: string) => {
        asked.push(path)
        return 'data:image/png;base64,AAAA'
      },
    },
  }
})
afterEach(() => { (globalThis as unknown as { window: unknown }).window = originalWindow })

describe('loadSkillIcon', () => {
  it('asks for no file of a skill that the list names no icon for', async () => {
    expect(await loadSkillIcon({ slug: 'wcag-audit', metadata: {} }, 'skill-icon-w1')).toBeNull()
    expect(asked).toEqual([])
  })

  it('reads the file that the list names', async () => {
    const skill = { slug: 'review', iconPath: '/home/me/.nexgile/workspaces/w/skills/review/icon.png', metadata: {} }
    expect(await loadSkillIcon(skill, 'skill-icon-w2')).toStartWith('data:image/png')
    expect(asked).toEqual(['skills/review/icon.png'])
  })
})
