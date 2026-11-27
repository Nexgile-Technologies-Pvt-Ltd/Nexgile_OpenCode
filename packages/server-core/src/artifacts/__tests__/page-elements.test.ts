/**
 * Edit in place on a page (ART-49 for html): the element the frame picked is found in the page's
 * HTML, the agent is told that element, and a version that changes anything else is refused.
 */
import { describe, expect, it } from 'bun:test'
import { checkSelectionGuard, locateSelection, parseArtifactSelection, selectionKindFor, selectionMessageText } from '@nexgile/shared/artifacts/selection'
import { PAGE_PICK_SCRIPT, parsePagePick } from '@nexgile/shared/artifacts/page-pick'
import { locatePageElement } from '../page-elements'

const PAGE = `<!doctype html>
<html><head><title>Spec</title><style>h1 { color: teal }</style></head>
<body>
  <header><h1 class="hero">One platform &amp; <em>audit</em>
     tracking</h1></header>
  <p>Intro <a href="#a">link</a> text.</p>
  <table><tr><td>Cell A</td><td>Cell B</td></tr></table>
  <p>Intro <a href="#a">link</a> text.</p>
  <img src="data:image/png;base64,AA" alt="pic">
  <script>var drawn = 1 < 2;</script>
</body></html>`

const at = (tag: string, text: string, occurrence = 0) => {
  const found = locatePageElement(PAGE, tag, text, occurrence)
  return found ? PAGE.slice(found.start, found.end) : null
}

describe('locatePageElement', () => {
  it('finds an element by its tag and its text as the browser reads it (entities decoded, nested tags in)', () => {
    expect(at('h1', 'One platform & audit tracking')).toBe('<h1 class="hero">One platform &amp; <em>audit</em>\n     tracking</h1>')
    expect(at('em', 'audit')).toBe('<em>audit</em>')
  })

  it('tells two elements with the same text apart by which one it is', () => {
    const first = locatePageElement(PAGE, 'p', 'Intro link text.', 0)!
    const second = locatePageElement(PAGE, 'p', 'Intro link text.', 1)!
    expect(PAGE.slice(first.start, first.end)).toBe('<p>Intro <a href="#a">link</a> text.</p>')
    expect(second.start).toBeGreaterThan(first.end)
    expect(locatePageElement(PAGE, 'p', 'Intro link text.', 2)).toBeNull()
  })

  it('finds cells of a table written without <tbody> (the browser adds one), and an element with no text', () => {
    expect(at('td', 'Cell B')).toBe('<td>Cell B</td>')
    expect(at('img', '')).toBe('<img src="data:image/png;base64,AA" alt="pic">')
  })

  it('finds nothing a script draws (not in the HTML)', () => {
    expect(at('h2', 'Drawn later')).toBeNull()
  })
})

describe('Edit in place on a page', () => {
  it('pages pick elements; a pick is checked', () => {
    expect(selectionKindFor('html')).toBe('element')
    expect(parseArtifactSelection({ kind: 'element', tag: 'h1', text: 'One platform & audit tracking', occurrence: 0 }))
      .toEqual({ kind: 'element', tag: 'h1', text: 'One platform & audit tracking', occurrence: 0 })
    expect(parseArtifactSelection({ kind: 'element', tag: 'H1 onclick', text: 'x' })).toBeNull()
    expect(parseArtifactSelection({ kind: 'element', tag: 'p', text: 'x'.repeat(301) })).toBeNull()
    expect(parsePagePick({ tag: 'h1', text: 'Hi', occurrence: 0, words: ' audit ', rect: { x: 1, y: 2, width: 3, height: 4 } }))
      .toEqual({ tag: 'h1', text: 'Hi', occurrence: 0, words: 'audit', rect: { x: 1, y: 2, width: 3, height: 4 } })
    expect(parsePagePick({ tag: 'h1', text: 'Hi', occurrence: -1, rect: { x: 1, y: 2, width: 3, height: 4 } })).toBeNull()
    // The script is the frame policy's own (marked, so a page never saves it)
    expect(PAGE_PICK_SCRIPT).toContain('data-nexgile-frame-policy="pick"')
  })

  it('locates the element for the agent, quotes its words, and holds the edits to it', () => {
    const selection = parseArtifactSelection({ kind: 'element', tag: 'h1', text: 'One platform & audit tracking', occurrence: 0, words: 'audit tracking' })!
    const result = locateSelection('html', PAGE, selection, { locateElement: locatePageElement })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { located } = result
    expect(located.part).toBe('<h1 class="hero">One platform &amp; <em>audit</em>\n     tracking</h1>')
    expect(located.highlighted).toBe('audit tracking')
    expect(located.where).toBe('the <h1> "One platform & audit tracking" (line 4)')
    expect(selectionMessageText('Say "review" instead', located, 'Spec')).toContain('> audit tracking')

    // A change inside the heading is the agent's to make; one outside it is refused
    const inside = PAGE.replace('One platform &amp; <em>audit</em>\n     tracking', 'One platform for audit review')
    expect(checkSelectionGuard(located.guard, PAGE, inside).ok).toBe(true)
    const outside = inside.replace('Cell B', 'Cell C')
    const refused = checkSelectionGuard(located.guard, PAGE, outside)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.detail).toContain('after the selected part')
  })

  it('says so when the picked part is not in the version, or nothing can find it', () => {
    const gone = parseArtifactSelection({ kind: 'element', tag: 'h2', text: 'Drawn later', occurrence: 0 })!
    const missing = locateSelection('html', PAGE, gone, { locateElement: locatePageElement })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error).toContain('not in this version of the page')
    const noLocator = locateSelection('html', PAGE, gone)
    expect(noLocator.ok).toBe(false)
  })
})
