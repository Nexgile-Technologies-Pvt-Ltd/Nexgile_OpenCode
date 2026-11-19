import { describe, expect, it } from 'bun:test'
import { checkSvg, sanitizeSvg, sanitizeSvgCss } from '../svg.ts'
import { validateArtifactContent } from '../content-checks.ts'

const clean = (source: string) => {
  const result = sanitizeSvg(source)
  if (!result.ok) throw new Error(result.message)
  return result
}

describe('sanitizeSvg (ART-18)', () => {
  it('removes <script> and onload, and keeps the picture', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)">
  <script>alert(document.cookie)</script>
  <circle cx="5" cy="5" r="4" fill="teal" onclick="alert(2)"/>
</svg>`)
    expect(result.svg).not.toMatch(/script|alert|onload|onclick/i)
    expect(result.svg).toContain('<circle cx="5" cy="5" r="4" fill="teal"/>')
    expect(result.removed).toEqual(expect.arrayContaining(['onload=', '<script>', 'onclick=']))
  })

  it('removes foreignObject with HTML in it, iframes and unknown elements', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></div></foreignObject><iframe src="https://example.com"/><rect width="1" height="1"/></svg>`)
    expect(result.svg).toBe('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')
    expect(result.removed).toEqual(expect.arrayContaining(['<foreignObject>', '<iframe>']))
  })

  it('keeps links to its own fragments and embedded pictures, and drops anything that would load', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>
<use href="#g"/><use xlink:href="#g"/>
<image href="https://tracker.example/pixel.png"/>
<image xlink:href="file:///etc/passwd"/>
<image href="data:image/png;base64,iVBORw0KGgo="/>
<image href="data:image/svg+xml;base64,PHN2Zz4="/>
<rect fill="url(#g)" style="fill: url(https://example.com/x.svg#a); stroke: url(#g)"/>
</svg>`)
    expect(result.svg).toContain('<use href="#g"/>')
    expect(result.svg).toContain('<use xlink:href="#g"/>')
    expect(result.svg).toContain('<image href="data:image/png;base64,iVBORw0KGgo="/>')
    expect(result.svg).not.toContain('tracker.example')
    expect(result.svg).not.toContain('file:')
    expect(result.svg).not.toContain('image/svg+xml')
    expect(result.svg).not.toContain('example.com')
    expect(result.svg).toContain('fill="url(#g)"')
    expect(result.svg).toContain('stroke: url(#g)')
  })

  it('turns a link into a group, keeping what it shows', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)" target="_blank"><text x="1" y="1">Go</text></a><a xlink:href="https://example.com"><rect width="2" height="2"/></a></svg>`)
    expect(result.svg).toBe('<svg xmlns="http://www.w3.org/2000/svg"><g><text x="1" y="1">Go</text></g><g><rect width="2" height="2"/></g></svg>')
  })

  it('cleans <style>: no @import, no outside url(), no expression()', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://fonts.example/a.css); .a { fill: url(#g); background: url('https://x.example/a.png'); width: expression(alert(1)) } .b { color: red }</style></svg>`)
    expect(result.svg).not.toContain('@import')
    expect(result.svg).not.toContain('x.example')
    expect(result.svg).not.toContain('expression')
    expect(result.svg).toContain('fill: url(#g)')
    expect(result.svg).toContain('.b { color: red }')
    expect(sanitizeSvgCss('a { fill: blue }')).toEqual({ css: 'a { fill: blue }', changed: false })
  })

  it('drops animations that would point an href or a handler somewhere', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg"><a><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="onclick" to="alert(1)"/><rect width="1" height="1"><animate attributeName="opacity" from="0" to="1" dur="1s"/></rect></a></svg>`)
    expect(result.svg).not.toContain('javascript')
    expect(result.svg).not.toContain('onclick')
    expect(result.svg).toContain('<animate attributeName="opacity" from="0" to="1" dur="1s"/>')
  })

  it('drops a DOCTYPE and the entities it declares (no entity expansion)', () => {
    const result = clean(`<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY a "aaaaaaaaaa"> <!ENTITY b "&a;&a;&a;&a;"> ]><svg xmlns="http://www.w3.org/2000/svg"><text>&b; &amp; &#65;&#x42;</text></svg>`)
    expect(result.svg).toBe('<svg xmlns="http://www.w3.org/2000/svg"><text> &amp; AB</text></svg>')
    expect(result.removed).toContain('doctype')
  })

  it('escapes text so it can never become markup', () => {
    const result = clean(`<svg xmlns="http://www.w3.org/2000/svg"><text><![CDATA[<script>alert(1)</script>]]></text><desc>&lt;img onerror=x&gt;</desc></svg>`)
    expect(result.svg).toContain('<text>&lt;script&gt;alert(1)&lt;/script&gt;</text>')
    expect(result.svg).toContain('<desc>&lt;img onerror=x&gt;</desc>')
  })

  it('keeps camelCase SVG names and adds the namespace when missing', () => {
    const result = clean(`<svg viewBox="0 0 4 2"><defs><clipPath id="c"><rect width="1" height="1"/></clipPath><filter id="f"><feGaussianBlur stdDeviation="1"/></filter></defs><textPath href="#c">x</textPath></svg>`)
    expect(result.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2">')).toBe(true)
    expect(result.svg).toContain('<clipPath id="c">')
    expect(result.svg).toContain('<feGaussianBlur stdDeviation="1"/>')
  })

  it('reads the size from width, height and viewBox', () => {
    expect(clean('<svg xmlns="http://www.w3.org/2000/svg" width="120px" height="80" viewBox="0 0 240 160"/>').size).toEqual({ width: 120, height: 80, viewBox: [0, 0, 240, 160] })
    expect(clean('<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0,0,10,5"/>').size).toEqual({ width: undefined, height: undefined, viewBox: [0, 0, 10, 5] })
  })

  it('refuses what is not one well-formed <svg>', () => {
    const cases: Array<[string, string]> = [
      ['', 'there is no <svg> element'],
      ['<html><body/></html>', 'the root element is <html>, not <svg>'],
      ['<svg></svg><svg></svg>', 'there is more than one root element'],
      ['<svg><g></svg>', '</svg> does not close <g>'],
      ['<svg><rect width="1"', 'the tag <rect> is not closed'],
      ['<svg>', '<svg> is not closed'],
      ['hello <svg/>', 'there is text outside the <svg> element'],
      ['<svg a="1" a="2"/>', '<svg> has a twice'],
    ]
    for (const [source, reason] of cases) {
      const result = sanitizeSvg(source)
      expect(result.ok, source).toBe(false)
      if (!result.ok) expect(result.message).toBe(`The SVG does not parse: ${reason}.`)
    }
    expect(checkSvg('<svg xmlns="http://www.w3.org/2000/svg"/>')).toEqual({ ok: true })
  })
})

describe('validateArtifactContent (ART-18)', () => {
  it('passes a Mermaid diagram that draws and refuses one that does not', async () => {
    expect(await validateArtifactContent('mermaid', 'flowchart LR\n  A[Sign in] --> B{Valid?}\n  B -->|yes| C[Home]\n')).toEqual({ ok: true })
    expect(await validateArtifactContent('mermaid', '---\ntitle: Login\n---\n%% comment\nsequenceDiagram\n  A->>B: hi\n')).toEqual({ ok: true })
    const bad = await validateArtifactContent('mermaid', 'loginflow\n  Sign in --> Home\n')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.message).toStartWith('The Mermaid diagram does not parse: Invalid mermaid header: "loginflow"')
    const empty = await validateArtifactContent('mermaid', '%% only a comment\n')
    expect(empty).toEqual({ ok: false, message: 'The Mermaid diagram is empty.' })
  })

  it('checks an SVG parses, and passes every other type', async () => {
    expect(await validateArtifactContent('svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).toEqual({ ok: true })
    expect((await validateArtifactContent('svg', '<div/>')).ok).toBe(false)
    expect(await validateArtifactContent('doc', '<div/>')).toEqual({ ok: true })
    expect(await validateArtifactContent('html', '')).toEqual({ ok: true })
  })

  it('compiles a data artifact, and refuses JSON that does not parse or binds a missing table (ART-34)', async () => {
    const good = { title: 'Signups', tiles: [{ kind: 'table', title: 'Monthly', table: 'monthly' }], data: { tables: { monthly: { columns: ['month', 'n'], rows: [['Jan', 1]] } } } }
    expect(await validateArtifactContent('data', JSON.stringify(good))).toEqual({ ok: true })
    const notJson = await validateArtifactContent('data', '{ title: ')
    expect(notJson.ok).toBe(false)
    if (!notJson.ok) expect(notJson.message).toStartWith('The data artifact is not valid JSON')
    const missing = await validateArtifactContent('data', JSON.stringify({ ...good, tiles: [{ kind: 'table', table: 'weekly' }] }))
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.message).toStartWith('The data artifact does not compile: tiles[0]')
      expect(missing.message).toContain('weekly')
    }
  })
})
