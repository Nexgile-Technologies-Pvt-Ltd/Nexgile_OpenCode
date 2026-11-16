import { describe, it, expect } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkSpecTaskMarkers, { SPEC_TASK_TAG_ATTRIBUTE, SPEC_TASK_TAG_ELEMENT } from '../remarkSpecTaskMarkers'

/** Renders like Markdown.tsx does, with the tag drawn as a plain span carrying its kind. */
function render(markdown: string): string {
  const components = {
    [SPEC_TASK_TAG_ELEMENT]: (props: Record<string, unknown>) => (
      <span data-tag={String(props[SPEC_TASK_TAG_ATTRIBUTE])} />
    ),
  } as Partial<Components>
  return renderToStaticMarkup(
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkSpecTaskMarkers]} components={components}>
      {markdown}
    </ReactMarkdown>,
  )
}

const checkboxes = (html: string) => html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? []

describe('remarkSpecTaskMarkers', () => {
  it('gives an optional task its checkbox and an optional tag, without the raw marker', () => {
    const html = render('- [ ]* 4. Update README/usage notes for the new parameter and function')
    expect(checkboxes(html)).toHaveLength(1)
    expect(checkboxes(html)[0]).not.toContain('checked')
    expect(html).toContain('<span data-tag="optional"></span>4. Update README/usage notes')
    expect(html).not.toContain('[ ]*')
    expect(html).toContain('class="task-list-item"')
    expect(html).toContain('class="contains-task-list"')
  })

  it('reads the chat summary form, where the title is bold', () => {
    const html = render('- [ ] **3. Add tests** — 3.1 storage\n- [ ]* **4. Update README** (optional) — document new signatures')
    expect(checkboxes(html)).toHaveLength(2)
    expect(html).toContain('<span data-tag="optional"></span><strong>4. Update README</strong>')
    expect(html).not.toContain('[ ]*')
  })

  it('ticks a finished optional task', () => {
    for (const mark of ['x', 'X']) {
      const html = render(`- [${mark}]* 4. Update README`)
      expect(checkboxes(html)).toHaveLength(1)
      expect(checkboxes(html)[0]).toContain('checked')
      expect(html).toContain('data-tag="optional"')
    }
  })

  it('shows queued and in-progress tasks as unticked, with their state', () => {
    const queued = render('- [~] 2.1 Write listOverdue')
    expect(checkboxes(queued)).toHaveLength(1)
    expect(checkboxes(queued)[0]).not.toContain('checked')
    expect(queued).toContain('<span data-tag="queued"></span>2.1 Write listOverdue')

    const running = render('- [-]* 4.1 Document the signatures')
    expect(running).toContain('<span data-tag="in-progress"></span><span data-tag="optional"></span>4.1 Document')
    expect(running).not.toContain('[-]')
  })

  it('labels the tasks under an optional task optional too, not its other bullets', () => {
    const html = render([
      '- [ ]* 4. Update README',
      '  - [ ] 4.1 Document `addTodo(title, dueDate?)`',
      '    - [x] 4.1.1 Add an example',
      '  - _Requirements: 1.1, 2.1_',
      '- [ ] 5. Release',
    ].join('\n'))
    expect(checkboxes(html)).toHaveLength(4)
    expect(html.match(/data-tag="optional"/g)).toHaveLength(3)
    expect(html).toContain('<span data-tag="optional"></span>4.1 Document')
    expect(html).toContain('<span data-tag="optional"></span>4.1.1 Add an example')
    expect(html).toContain('<em>Requirements: 1.1, 2.1</em>')
    expect(html).not.toMatch(/data-tag="optional"><\/span><em>Requirements/)
    expect(html).toContain('<input type="checkbox" disabled=""/> 5. Release')
    expect(html).not.toContain('[ ]*')
  })

  it('labels a sub-task once, with its own state first', () => {
    const own = render('- [ ]* 4. Update README\n  - [ ]* 4.1 Document it')
    expect(own.match(/data-tag="optional"/g)).toHaveLength(2)

    const running = render('- [ ]* 4. Update README\n  - [-] 4.1 Document it')
    expect(running).toContain('<span data-tag="in-progress"></span><span data-tag="optional"></span>4.1 Document it')
  })

  it('labels nothing under a required task', () => {
    const html = render('- [ ] 4. Update README\n  - [ ] 4.1 Document it')
    expect(checkboxes(html)).toHaveLength(2)
    expect(html).not.toContain('data-tag')
  })

  it('leaves GFM checkboxes and other text alone', () => {
    const plain = render('- [ ] 1. Extend addTodo\n- [x] 2. Done')
    expect(checkboxes(plain)).toHaveLength(2)
    expect(plain).not.toContain('data-tag')

    for (const text of ['- [ ]*no space after the star', '- see [x]* in the middle', '[ ]* 4. Not in a list', '- [y]* 4. Not a mark']) {
      const html = render(text)
      expect(checkboxes(html)).toHaveLength(0)
      expect(html).not.toContain('data-tag')
    }
  })
})
