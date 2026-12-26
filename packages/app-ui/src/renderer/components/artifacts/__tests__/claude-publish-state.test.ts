/** Publish to Claude in the Export menus: who is asked to connect a Claude account, and who is not offered it at all. */
import { describe, expect, it } from 'bun:test'
import { claudePublishState } from '../artifact-share'

const allowed = { enabled: true, publishToClaude: true }
const t = (key: string) => key

describe('Publish to Claude', () => {
  it('asks for a Claude account on the desktop, where one can be connected', () => {
    expect(claudePublishState({ type: 'html' }, allowed, false, t)).toEqual({ offered: true, reason: 'artifacts.share.publishNeedsAccount' })
    expect(claudePublishState({ type: 'html' }, allowed, true, t)).toEqual({ offered: true })
  })

  it('is not offered in a cloud workspace without one: nobody can connect a Claude account there', () => {
    expect(claudePublishState({ type: 'html' }, allowed, false, t, 'cloud')).toEqual({ offered: false })
    expect(claudePublishState({ type: 'html' }, { enabled: true, publishToClaude: false }, false, t, 'cloud')).toEqual({ offered: false })
    expect(claudePublishState({ type: 'html' }, allowed, true, t, 'cloud')).toEqual({ offered: true })
  })
})
