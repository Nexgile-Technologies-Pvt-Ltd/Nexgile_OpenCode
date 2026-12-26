import { describe, expect, it } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { membersDescription } from '../permissions'

// The Members page of a programme said "Choose who can see and change this project."

describe('the line under Members', () => {
  const words = en as Record<string, string>

  it('speaks of the programme on a programme, and of the project elsewhere', () => {
    for (const manage of [true, false]) {
      expect(words[membersDescription('programme', manage)]).toContain('this programme')
      expect(words[membersDescription(undefined, manage)]).toContain('this project')
    }
  })
})
