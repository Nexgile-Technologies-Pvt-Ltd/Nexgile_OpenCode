import { describe, expect, it } from 'bun:test'
import { artifactToBringBack, nextDisplacedArtifact, sidePaneToClose } from '../side-pane-turns'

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

describe('an artifact the agent\'s browser pushed aside', () => {
  const shown = { artifactId: 'plan', browserOpen: false }
  const both = { artifactId: 'plan', browserOpen: true }
  const browserOnly = { artifactId: null, browserOpen: true }

  it('is remembered when the browser opens over it during a turn, and comes back when the turn ends', () => {
    const displaced = nextDisplacedArtifact(null, shown, both, 'artifact', true)
    expect(displaced).toEqual({ artifactId: 'plan' })
    // The panel closes; the browser stays while the agent works
    const kept = nextDisplacedArtifact(displaced, both, browserOnly, null, true)
    expect(kept).toEqual({ artifactId: 'plan' })
    expect(artifactToBringBack(kept, browserOnly, true, true)).toBeNull()
    expect(artifactToBringBack(kept, browserOnly, true, false)).toBe('plan')
  })

  it('is not remembered when the person opens the browser between turns', () => {
    expect(nextDisplacedArtifact(null, shown, both, 'artifact', false)).toBeNull()
  })

  it('is forgotten when the person closes the browser or opens an artifact', () => {
    const displaced = { artifactId: 'plan' }
    expect(nextDisplacedArtifact(displaced, browserOnly, { artifactId: null, browserOpen: false }, null, true)).toBeNull()
    expect(nextDisplacedArtifact(displaced, browserOnly, { artifactId: 'deck', browserOpen: true }, 'browser', true)).toBeNull()
  })

  it('does not come back over an artifact already shown, or once the browser is closed', () => {
    const displaced = { artifactId: 'plan' }
    expect(artifactToBringBack(displaced, { artifactId: 'deck', browserOpen: false }, true, false)).toBeNull()
    expect(artifactToBringBack(displaced, { artifactId: null, browserOpen: false }, true, false)).toBeNull()
    expect(artifactToBringBack(null, browserOnly, true, false)).toBeNull()
  })
})
