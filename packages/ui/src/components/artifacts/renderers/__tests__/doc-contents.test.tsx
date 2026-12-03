import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkHeadingIds, { createHeadingSlugger, headingSlug } from '../../../markdown/remarkHeadingIds'
import { DOC_HEADING_PREFIX, contentsEntries, extractDocContents } from '../doc-contents'

const DOC = `# Mobile banking brief

A plan for the first release of Harbor's app.

## Goals

Text.

## Risks & open questions

### Card freeze

| a | b |
| - | - |
| 1 | 2 |

\`\`\`markdown
## Not a heading
\`\`\`

$$
E = mc^2
$$

## Goals

Again.
`

describe('headingSlug and the slugger (GitHub ids)', () => {
  it('lower-cases, drops punctuation and joins words with hyphens', () => {
    expect(headingSlug('Risks & open questions')).toBe('risks--open-questions')
    expect(headingSlug('What’s new in 2.0?')).toBe('whats-new-in-20')
    expect(headingSlug('Überblick')).toBe('überblick')
    expect(headingSlug('!!!')).toBe('section')
  })

  it('numbers repeats', () => {
    const slug = createHeadingSlugger()
    expect([slug('Goals'), slug('Goals'), slug('Goals-1'), slug('Goals')]).toEqual(['goals', 'goals-1', 'goals-1-1', 'goals-2'])
  })
})

describe('extractDocContents (ART-17)', () => {
  it('splits off the title and reads the summary under it', () => {
    const doc = extractDocContents(DOC)
    expect(doc.title).toBe('Mobile banking brief')
    expect(doc.summary).toBe("A plan for the first release of Harbor's app.")
    expect(doc.body.startsWith('A plan for the first release')).toBe(true)
  })

  it('lists the body headings with prefixed, numbered ids, never a heading inside a code fence', () => {
    const doc = extractDocContents(DOC)
    expect(doc.headings).toEqual([
      { depth: 2, text: 'Goals', id: 'doc-goals' },
      { depth: 2, text: 'Risks & open questions', id: 'doc-risks--open-questions' },
      { depth: 3, text: 'Card freeze', id: 'doc-card-freeze' },
      { depth: 2, text: 'Goals', id: 'doc-goals-1' },
    ])
  })

  it('gives the rendered headings the same ids', () => {
    const doc = extractDocContents(DOC)
    const html = renderToStaticMarkup(
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath, [remarkHeadingIds, { prefix: DOC_HEADING_PREFIX }]]}>{doc.body}</ReactMarkdown>,
    )
    const ids = [...html.matchAll(/<h[1-6] id="([^"]+)"/g)].map(m => m[1])
    expect(ids).toEqual(doc.headings.map(h => h.id))
  })

  it('reads a doc without a title', () => {
    const doc = extractDocContents('Intro line.\n\n## One\n\n## Two\n')
    expect(doc.title).toBeUndefined()
    expect(doc.summary).toBe('Intro line.')
    expect(doc.body).toBe('Intro line.\n\n## One\n\n## Two\n')
    expect(doc.headings.map(h => h.id)).toEqual(['doc-one', 'doc-two'])
  })

  it('takes no summary when a heading or a list comes first', () => {
    expect(extractDocContents('# T\n\n## A\n').summary).toBeUndefined()
    expect(extractDocContents('# T\n\n- a\n- b\n').summary).toBeUndefined()
  })

  it('reads 30 headings of a long doc quickly', () => {
    const long = ['# Long', '', 'Summary.', ...Array.from({ length: 30 }, (_, i) => `\n## Section ${i + 1}\n\n${'Words go here. '.repeat(100)}`)].join('\n')
    expect(extractDocContents(long).headings).toHaveLength(30)
    // Measured after that first read and a collection, the fastest of three: one read on the macOS runner took
    // 254 ms where the run before took 146 ms, a pause of the runtime in the whole suite's process (DSK-12)
    Bun.gc(true)
    const times = Array.from({ length: 3 }, () => {
      const start = performance.now()
      extractDocContents(long)
      return performance.now() - start
    })
    // An Intel Mac (darwin x64: the CI runner by hand, DSK-12 step 7) is about a third slower than the runners of
    // every push: the limit is doubled there (#560)
    expect(Math.min(...times)).toBeLessThan(200 * (process.platform === 'darwin' && process.arch === 'x64' ? 2 : 1))
  })
})

describe('contentsEntries', () => {
  it('shows levels 2 and 3', () => {
    const entries = contentsEntries([
      { depth: 2, text: 'A', id: 'a' }, { depth: 3, text: 'B', id: 'b' }, { depth: 4, text: 'C', id: 'c' },
    ])
    expect(entries.map(e => e.id)).toEqual(['a', 'b'])
  })

  it('starts from the top level the body uses', () => {
    expect(contentsEntries([{ depth: 3, text: 'A', id: 'a' }, { depth: 4, text: 'B', id: 'b' }, { depth: 5, text: 'C', id: 'c' }]).map(e => e.id)).toEqual(['a', 'b'])
    expect(contentsEntries([])).toEqual([])
  })
})
