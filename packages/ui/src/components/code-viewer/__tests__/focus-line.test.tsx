import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ShikiCodeViewer } from '../ShikiCodeViewer'

const marked = (html: string) => [...html.matchAll(/<div aria-current="location"[^>]*>(\d+)<\/div>/g)].map(m => m[1])

describe('the line a link points at (#1114)', () => {
  test('is marked in the gutter, counted from the first line shown', () => {
    const code = 'one\ntwo\nthree'
    expect(marked(renderToStaticMarkup(<ShikiCodeViewer code={code} filePath="a.sql" focusLine={2} />))).toEqual(['2'])
    expect(marked(renderToStaticMarkup(<ShikiCodeViewer code={code} filePath="a.sql" startLine={10} focusLine={12} />))).toEqual(['12'])
  })

  test('is nothing without one, or past the end of the file', () => {
    expect(marked(renderToStaticMarkup(<ShikiCodeViewer code="one" filePath="a.sql" />))).toEqual([])
    expect(marked(renderToStaticMarkup(<ShikiCodeViewer code="one" filePath="a.sql" focusLine={99} />))).toEqual([])
  })
})
