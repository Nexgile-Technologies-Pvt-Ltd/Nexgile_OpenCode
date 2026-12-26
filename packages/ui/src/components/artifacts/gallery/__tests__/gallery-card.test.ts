import { describe, expect, it } from 'bun:test'
import { ARTIFACT_TYPES } from '@nexgile/core/types'
import {
  ARTIFACT_TYPE_TINT_TOKENS,
  LIVE_PREVIEW_TYPES,
  THUMBNAIL_TYPES,
  artifactTint,
  codePreview,
  docPreview,
  galleryBadges,
  galleryCardLabelParts,
  galleryPreviewKind,
  longArtifactDate,
  plainText,
  shortArtifactDate,
} from '../gallery-card'

const DOC = `# Mobile banking app brief
*What we build first, and why.*

## Goals
Customers want to **check balances** and [pay bills](https://example.com) without calling us.

\`\`\`mermaid
graph TD; A-->B
\`\`\`

| Phase | When |
| --- | --- |
| 1 | Q1 |

- Faster sign-in
- \`2FA\` by default
`

describe('preview per type', () => {
  it('draws a doc and code from their content, and every other type from its thumbnail', () => {
    expect(galleryPreviewKind('doc')).toBe('doc')
    expect(galleryPreviewKind('code')).toBe('code')
    for (const type of ARTIFACT_TYPES.filter(t => t !== 'doc' && t !== 'code')) expect(galleryPreviewKind(type)).toBe('thumbnail')
    // Every type is either live or captured, never both
    expect([...LIVE_PREVIEW_TYPES, ...THUMBNAIL_TYPES].sort()).toEqual([...ARTIFACT_TYPES].sort())
  })

  it("a doc card shows the doc's own title and first lines, without Markdown, fences or tables", () => {
    const preview = docPreview(DOC, 'Banking brief')
    expect(preview.title).toBe('Mobile banking app brief')
    expect(preview.lines).toEqual([
      'What we build first, and why.',
      'Goals',
      'Customers want to check balances and pay bills without calling us.',
      'Faster sign-in',
      '2FA by default',
    ])
  })

  it("renaming the artifact changes the caption, not the doc's title; a doc without one shows the name", () => {
    expect(docPreview(DOC, 'Renamed').title).toBe('Mobile banking app brief')
    expect(docPreview('Just a line of text.', 'Quick note')).toEqual({ title: 'Quick note', lines: ['Just a line of text.'] })
    expect(docPreview('', 'Empty').lines).toEqual([])
  })

  it('keeps at most the asked number of lines', () => {
    const many = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')
    expect(docPreview(many, 'x').lines).toHaveLength(6)
    expect(docPreview(many, 'x', 2).lines).toEqual(['Paragraph 1.', 'Paragraph 2.'])
  })

  it('code shows its first 12 lines, tabs as spaces', () => {
    const source = Array.from({ length: 30 }, (_, i) => `\tline ${i + 1}`).join('\n')
    const preview = codePreview(source)
    expect(preview.split('\n')).toHaveLength(12)
    expect(preview.split('\n')[0]).toBe('  line 1')
    expect(codePreview('a\r\nb\n\n\n')).toBe('a\nb')
  })

  it('plain text takes inline Markdown off', () => {
    expect(plainText('**Bold** and _italic_ and `code` and ![alt](x.png) <b>tag</b> ~~gone~~')).toBe('Bold and italic and code and alt tag gone')
    expect(plainText('snake_case_name stays')).toBe('snake_case_name stays')
    expect(plainText('[the *guide*](https://a.example/b) and `[a](b)`')).toBe('the guide and [a](b)')
  })

  // Found by hand: a runbook's card showed "&lt;b&gt;1&lt;/b&gt;" and `environment variable "" not set`
  it('shows escaped characters as the doc does, and a code span letter for letter', () => {
    expect(plainText('On call: Mira 望遠鏡 &lt;b&gt;1&lt;/b&gt; &amp; Co&#46; &#x1F52D;')).toBe('On call: Mira 望遠鏡 <b>1</b> & Co. 🔭')
    expect(plainText('panics with `environment variable "<NAME>" not set` if **`A_B_C`** is empty')).toBe('panics with environment variable "<NAME>" not set if A_B_C is empty')
    expect(plainText('2 \\* 3 \\_ 4, 5 < 6 and 7 > 6, &unknown; `` a`b ``')).toBe('2 * 3 _ 4, 5 < 6 and 7 > 6, &unknown; a`b')
  })
})

describe('dates', () => {
  const now = new Date(2026, 10, 19, 10, 0, 0)
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()

  it('is relative within a week', () => {
    expect(shortArtifactDate(ago(10_000), now)).toBe('now')
    expect(shortArtifactDate(ago(5 * 60_000), now)).toBe('5 minutes ago')
    expect(shortArtifactDate(ago(3 * 3_600_000), now)).toBe('3 hours ago')
    expect(shortArtifactDate(new Date(2026, 10, 18, 9, 0).toISOString(), now)).toBe('yesterday')
    expect(shortArtifactDate(new Date(2026, 10, 17, 22, 0).toISOString(), now)).toBe('2 days ago')
  })

  it('then the day, with the year only when it is another year', () => {
    expect(shortArtifactDate(new Date(2026, 10, 12, 9, 0).toISOString(), now)).toBe('Nov 12')
    expect(shortArtifactDate(new Date(2025, 10, 12, 9, 0).toISOString(), now)).toBe('Nov 12, 2025')
    expect(shortArtifactDate('not a date', now)).toBe('')
    expect(longArtifactDate(new Date(2026, 10, 12, 9, 0).toISOString())).toBe('November 12, 2026')
  })
})

describe('card', () => {
  const now = new Date(2026, 10, 19, 10, 0, 0)

  it('names itself by name, type and date ("Launch plan, Doc, updated 2 days ago")', () => {
    const parts = galleryCardLabelParts({ name: 'Launch plan', type: 'doc', updatedAt: new Date(2026, 10, 17, 9, 0).toISOString() }, now)
    expect(parts).toEqual({ name: 'Launch plan', type: 'doc', when: '2 days ago' })
  })

  it('shows Pinned, Shared for an imported artifact, and Beta for a whiteboard', () => {
    expect(galleryBadges({ type: 'doc', origin: 'local' })).toEqual([])
    expect(galleryBadges({ type: 'whiteboard', origin: 'imported', pinned: true })).toEqual(['pinned', 'shared', 'beta'])
  })

  it('tints the well per type from the artifact tokens, letting a design system set its own', () => {
    for (const type of ARTIFACT_TYPES) {
      expect(artifactTint(type)).toBe(`var(--artifact-tint-${type}, color-mix(in srgb, var(--art-chart-${ARTIFACT_TYPE_TINT_TOKENS[type]}) 12%, var(--art-well)))`)
    }
    // The main types read apart
    const main = ['doc', 'code', 'html', 'slides', 'design', 'sheet'] as const
    expect(new Set(main.map(type => ARTIFACT_TYPE_TINT_TOKENS[type])).size).toBe(main.length)
  })
})
