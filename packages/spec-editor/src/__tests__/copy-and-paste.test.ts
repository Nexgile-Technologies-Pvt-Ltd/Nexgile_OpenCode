/**
 * A copy in the editor is HTML until it is pasted: what the schema writes to HTML, it reads back (`schema.ts`), so that a
 * list of tasks cut and pasted keeps its boxes, numbers, details and nesting, and a block of code its language. The DOM is
 * domino's.
 */
import { describe, expect, it } from 'bun:test'
import { createDocument } from '@mixmark-io/domino'
import { DOMParser, DOMSerializer } from '@tiptap/pm/model'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'

/** A new page and an empty element of it (this package's types have no DOM). */
function element() {
  const page = createDocument('<!doctype html><body></body>', true)
  return { page, body: page.createElement('div') }
}

/** The Markdown of `markdown` after it was all cut and pasted. */
function pasted(markdown: string, kind: SpecDocumentKind): string {
  const schema = specSchema(kind)
  const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc)
  const { page, body } = element()
  DOMSerializer.fromSchema(schema).serializeFragment(doc.content, { document: page as never }, body as never)
  // through its text, as a clipboard has it
  const read = page.createElement('div')
  read.innerHTML = body.innerHTML
  return serializeSpecDoc(DOMParser.fromSchema(schema).parse(read as never))
}

describe('cut and paste', () => {
  it('a task list keeps its boxes, numbers, nesting and details', () => {
    const tasks = '- [x] 1. First task\n  - Do the *thing*\n  - _Requirements: 1.1, 1.2_\n- [ ] 2. Second\n  - [-] 2.1 Third\n  - [ ]* 2.2 Optional\n- [~] 3. Queued\n'
    expect(pasted(tasks, 'tasks')).toBe(tasks.replace('*thing*', '_thing_'))
  })

  it('a task list of any document keeps its boxes, and a bullet list stays one', () => {
    for (const markdown of ['- [x] done\n- [ ] open\n', '- one\n  - two\n- three\n', '3. three\n4. four\n']) expect(pasted(markdown, 'design')).toBe(markdown)
  })

  it('a block of code keeps its language, and Markdown the schema does not model its text', () => {
    for (const markdown of ['```mermaid\ngraph LR\n  A --> B\n```\n', '```\nplain\n```\n', '<div>\n  raw\n</div>\n']) expect(pasted(markdown, 'design')).toBe(markdown)
  })
})

describe('HTML from elsewhere', () => {
  const read = (html: string, kind: SpecDocumentKind = 'design') => {
    const { body } = element()
    body.innerHTML = html
    return serializeSpecDoc(DOMParser.fromSchema(specSchema(kind)).parse(body as never))
  }

  it("a page's `<pre>` is a block of code with the language its classes name", () => {
    expect(read('<p>Run:</p><div class="highlight highlight-source-shell"><pre>docker <b>compose</b> up\n  curl x\n</pre></div>')).toBe('Run:\n\n```sh\ndocker compose up\n  curl x\n```\n')
    expect(read('<ol><li><p>Run</p><pre><code class="language-java">int a;<br>int b;</code></pre></li></ol>')).toBe('1. Run\n\n   ```java\n   int a;\n   int b;\n   ```\n')
  })

  it('attributes that are none of the schema are left out', () => {
    expect(read('<ul data-type="spec-task-list"><li data-type="spec-task" data-state="hacked" data-id="1); drop" data-indent="x">One</li></ul>', 'tasks')).toBe('- [ ] One\n')
  })
})
