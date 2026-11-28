import { describe, expect, it } from 'bun:test'
import {
  ARTIFACT_WINDOW_PARAM,
  ARTIFACT_WINDOW_VERSION_PARAM,
  artifactWindowQuery,
  artifactWindowRoute,
  artifactWindowTarget,
  artifactWindowTitle,
  isArtifactWindowId,
  parseArtifactWindowTarget,
} from '../artifact-window'
import { staysInArtifactWindow } from '../../renderer/lib/artifact-window'

describe('Open in browser: the browser-view window of a creation', () => {
  it('takes only artifact ids, never a path or a URL', () => {
    expect(isArtifactWindowId('launch-plan-3fa9c1')).toBe(true)
    for (const bad of ['', '../etc/passwd', 'Launch plan', 'a/b', 'https://x.test', 'UPPER', 'a--b', '-a', 7, null, undefined, 'a'.repeat(65)]) {
      expect(isArtifactWindowId(bad)).toBe(false)
    }
  })

  it('names a version only when it is a whole number from 1', () => {
    expect(artifactWindowTarget('plan-1')).toEqual({ artifactId: 'plan-1' })
    expect(artifactWindowTarget('plan-1', 3)).toEqual({ artifactId: 'plan-1', version: 3 })
    expect(artifactWindowTarget('plan-1', '2')).toEqual({ artifactId: 'plan-1', version: 2 })
    for (const version of [0, -1, 1.5, '0', 'x', '2abc', Number.NaN]) {
      expect(artifactWindowTarget('plan-1', version)).toEqual({ artifactId: 'plan-1' })
    }
    expect(artifactWindowTarget('../plan', 2)).toBeNull()
  })

  it('loads the renderer on the creation\'s own route, and reads it back from the URL', () => {
    const latest = artifactWindowQuery('ws-1', { artifactId: 'plan-1' })
    expect(latest).toEqual({ workspaceId: 'ws-1', [ARTIFACT_WINDOW_PARAM]: 'plan-1', route: 'artifacts/plan-1' })
    const v2 = artifactWindowQuery('ws-1', { artifactId: 'plan-1', version: 2 })
    expect(v2).toEqual({ workspaceId: 'ws-1', [ARTIFACT_WINDOW_PARAM]: 'plan-1', [ARTIFACT_WINDOW_VERSION_PARAM]: '2', route: 'artifacts/plan-1/v/2' })

    // The app's navigation adds its own params to the URL; the creation is still read
    const search = `?${new URLSearchParams({ ...v2, ws: 'my-ws', panels: 'x' }).toString()}`
    expect(parseArtifactWindowTarget(search)).toEqual({ artifactId: 'plan-1', version: 2 })
    expect(parseArtifactWindowTarget('?workspaceId=ws-1&route=allSessions')).toBeNull()
    expect(parseArtifactWindowTarget(`?${ARTIFACT_WINDOW_PARAM}=..%2Fx`)).toBeNull()
  })

  it('routes the creation\'s own pages to itself and everything else to an app window', () => {
    const target = { artifactId: 'plan-1' }
    expect(artifactWindowRoute(target)).toBe('artifacts/plan-1')
    expect(staysInArtifactWindow(target, 'artifacts/plan-1')).toBe(true)
    expect(staysInArtifactWindow(target, 'artifacts/plan-1/v/3')).toBe(true)
    for (const elsewhere of ['artifacts', 'artifacts/plan-10', 'artifacts/other-2', 'allSessions/session/abc', 'action/new-session?input=x', 'projects/p']) {
      expect(staysInArtifactWindow(target, elsewhere)).toBe(false)
    }
  })

  it('titles the window with the creation\'s name', () => {
    expect(artifactWindowTitle('Launch plan', 'Nexgile Code')).toBe('Launch plan — Nexgile Code')
    expect(artifactWindowTitle('  ', 'Nexgile Code')).toBe('Nexgile Code')
    expect(artifactWindowTitle(undefined, 'Nexgile Code')).toBe('Nexgile Code')
  })
})
