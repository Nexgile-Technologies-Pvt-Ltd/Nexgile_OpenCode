/**
 * ArtifactChrome and ArtifactState (ART-12, #245): each state has an accessible name, invalid shows its
 * source, the chrome carries its theme, type label, byline and summary.
 */
import { describe, expect, it } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ArtifactChrome, formatArtifactDate } from '../ArtifactChrome'
import { ARTIFACT_STATE_KINDS, ArtifactState, formatArtifactBytes } from '../ArtifactState'
import { otherArtifactTheme, resolveArtifactTheme } from '../artifact-theme'

describe('ArtifactState', () => {
  it('gives every state an accessible name and its theme', () => {
    for (const kind of ARTIFACT_STATE_KINDS) {
      for (const theme of ['light', 'dark'] as const) {
        const html = renderToStaticMarkup(<ArtifactState kind={kind} theme={theme} />)
        expect(html).toContain(`data-art-state="${kind}"`)
        expect(html).toContain(`data-art-theme="${theme}"`)
        if (kind === 'loading') {
          expect(html).toContain('role="status"')
          expect(html).toContain('aria-busy="true"')
          expect(html).toContain('aria-label="artifacts.state.loading"')
        } else {
          // Named by its own title
          const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1]
          expect(id).toBeTruthy()
          expect(html).toContain(`id="${id}"`)
        }
      }
    }
  })

  it('shows what went wrong and the source, as it is, for invalid content', () => {
    const html = renderToStaticMarkup(
      <ArtifactState kind="invalid" theme="light" error="Parse error on line 2" source={'flowchart LR\n  A --> <b>'} />,
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('Parse error on line 2')
    expect(html).toContain('<pre class="art-state-source" tabindex="0" aria-label="artifacts.state.source">flowchart LR\n  A --&gt; &lt;b&gt;</pre>')
  })

  it('says how large and the limit for too-large', () => {
    expect(formatArtifactBytes(7_340_032)).toBe('7 MB')
    expect(formatArtifactBytes(1_572_864)).toBe('1.5 MB')
    expect(formatArtifactBytes(655_360)).toBe('640 KB')
    expect(formatArtifactBytes(900)).toBe('900 bytes')
    const html = renderToStaticMarkup(<ArtifactState kind="too-large" theme="dark" size={7_340_032} limit={5_242_880} />)
    expect(html).toContain('artifacts.state.tooLargeBody')
  })

  it('takes a title, a description and actions of the view', () => {
    const html = renderToStaticMarkup(
      <ArtifactState kind="empty" theme="light" title="Nothing yet" description="Ask an agent." actions={<button type="button">Design</button>} />,
    )
    expect(html).toContain('>Nothing yet</h2>')
    expect(html).toContain('>Ask an agent.</p>')
    expect(html).toContain('<div class="art-state-actions"><button type="button">Design</button></div>')
  })
})

describe('ArtifactChrome', () => {
  it('draws the type icon with its name, the title, the byline and the summary', () => {
    const html = renderToStaticMarkup(
      <ArtifactChrome type="sheet" title="Weekly loaves" author={{ kind: 'agent' }} date="2026-11-19T09:30:00Z" summary="Loaves per day." theme="dark" />,
    )
    expect(html).toContain('data-art-theme="dark"')
    expect(html).toContain('role="img" aria-label="artifacts.type.sheet"')
    expect(html).toContain('<h2 class="art-chrome-title">Weekly loaves</h2>')
    expect(html).toContain('artifacts.chrome.agentAuthor')
    expect(html).toContain('<time dateTime="2026-11-19T09:30:00.000Z">')
    expect(html).toContain('<p class="art-chrome-summary">Loaves per day.</p>')
  })

  it("names a person who wrote it, and leaves the date out when it can't be read", () => {
    const html = renderToStaticMarkup(
      <ArtifactChrome type="doc" title="Plan" author={{ kind: 'person', name: 'Pradeep' }} date="not a date" theme="light" headingLevel={1} />,
    )
    expect(html).toContain('<h1 class="art-chrome-title">Plan</h1>')
    expect(html).toContain('<p class="art-chrome-byline">Pradeep</p>')
    expect(html).not.toContain('<time')
    expect(formatArtifactDate('2026-11-19T09:30:00Z', 'en-GB')).toBe('19 Nov 2026')
  })
})

describe('the theme an artifact shows in', () => {
  it("follows the app unless the view picked one", () => {
    expect(resolveArtifactTheme(true)).toBe('dark')
    expect(resolveArtifactTheme(false)).toBe('light')
    expect(resolveArtifactTheme(true, 'light')).toBe('light')
    expect(resolveArtifactTheme(false, null)).toBe('light')
    expect(otherArtifactTheme('light')).toBe('dark')
  })
})
