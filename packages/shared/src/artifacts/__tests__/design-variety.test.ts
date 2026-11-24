import { describe, expect, it } from 'bun:test'
import { designStyleOfContent, recentDesignStylesNote } from '../design-variety.ts'

describe('designStyleOfContent', () => {
  it("reads an html page's first style link", () => {
    expect(designStyleOfContent('html', '<link rel="stylesheet" href="kit:styles/paper.css"><link href="kit:styles/mono.css">')).toBe('paper')
    expect(designStyleOfContent('html', '<link rel="stylesheet" href="kit:ui.css">')).toBeUndefined()
    expect(designStyleOfContent('html', '<link href="kit:styles/unknown.css">')).toBeUndefined()
  })

  it("reads a deck's or design's theme, dark or as a base", () => {
    expect(designStyleOfContent('slides', JSON.stringify({ theme: 'midnight-dark', slides: [] }))).toBe('midnight')
    expect(designStyleOfContent('design', JSON.stringify({ theme: { base: 'Botanical' }, frames: [] }))).toBe('botanical')
    expect(designStyleOfContent('slides', JSON.stringify({ theme: 'light', slides: [] }))).toBeUndefined()
  })

  it("reads a dashboard's style and never throws on other content", () => {
    expect(designStyleOfContent('data', JSON.stringify({ style: 'terminal', tiles: [] }))).toBe('terminal')
    expect(designStyleOfContent('data', 'not json')).toBeUndefined()
    expect(designStyleOfContent('slides', '[1, 2]')).toBeUndefined()
    expect(designStyleOfContent('doc', '# kit:styles/studio.css')).toBeUndefined()
  })
})

describe('recentDesignStylesNote', () => {
  it('names each style once, newest first', () => {
    expect(recentDesignStylesNote(['studio', undefined, 'paper', 'studio'])).toStartWith('Recently used design styles in this workspace, newest first: studio, paper.')
  })

  it('is empty when nothing named a style', () => {
    expect(recentDesignStylesNote([undefined, undefined])).toBe('')
    expect(recentDesignStylesNote([])).toBe('')
  })
})
