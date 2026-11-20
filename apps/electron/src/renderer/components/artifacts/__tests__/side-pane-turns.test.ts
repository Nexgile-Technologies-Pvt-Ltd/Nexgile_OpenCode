import { describe, expect, it } from 'bun:test'
import { sidePaneToClose } from '../side-pane-turns'

describe('sidePaneToClose', () => {
  it('an artifact opened while the browser is open closes the browser', () => {
    expect(sidePaneToClose({ artifactId: null, browserOpen: true }, { artifactId: 'plan', browserOpen: true })).toBe('browser')
    // Another artifact in the panel counts as opening one
    expect(sidePaneToClose({ artifactId: 'plan', browserOpen: true }, { artifactId: 'deck', browserOpen: true })).toBe('browser')
  })

  it('the browser opened while an artifact is open closes the artifact panel', () => {
    expect(sidePaneToClose({ artifactId: 'plan', browserOpen: false }, { artifactId: 'plan', browserOpen: true })).toBe('artifact')
  })

  it('one pane alone, or nothing new, closes nothing', () => {
    expect(sidePaneToClose({ artifactId: null, browserOpen: false }, { artifactId: 'plan', browserOpen: false })).toBeNull()
    expect(sidePaneToClose({ artifactId: null, browserOpen: false }, { artifactId: null, browserOpen: true })).toBeNull()
    expect(sidePaneToClose({ artifactId: 'plan', browserOpen: true }, { artifactId: 'plan', browserOpen: true })).toBeNull()
  })
})
