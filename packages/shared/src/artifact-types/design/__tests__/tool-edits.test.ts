import { describe, expect, it } from 'bun:test'
import { applyDesignToolEdits, changedDesignFrames, DESIGN_MAX_FRAMES, isDesignFramePath, parseDesignContent } from '../index.ts'

const frame = (id: string) => ({ id, preset: 'social-square', elements: [{ type: 'text', name: 'headline', text: id, fontSize: 72 }] })
const SPEC = { title: 'Posts', frames: [frame('post-1'), frame('post-2'), frame('post-3')] }

describe('parseDesignContent', () => {
  it('reads frames, or one frame of top-level elements', () => {
    expect(parseDesignContent(JSON.stringify(SPEC)).ok).toBe(true)
    expect(parseDesignContent('{"elements":[]}').ok).toBe(true)
  })

  it('refuses what is not a design', () => {
    const error = (content: string) => {
      const parsed = parseDesignContent(content)
      return parsed.ok ? '' : parsed.error
    }
    expect(error('<!doctype html>')).toContain('not JSON')
    expect(error('[]')).toContain('JSON object')
    expect(error('{"title":"x"}')).toContain('no "frames"')
    expect(error('{"frames":[]}')).toContain('non-empty')
    expect(error('{"frames":[1]}')).toContain('frames[0] is not an object')
    expect(error('{"frames":[{"id":"a b"}]}')).toContain('frames[0].id')
    expect(error('{"frames":[{"elements":{}}]}')).toContain('elements is not an array')
    expect(error(JSON.stringify({ frames: [frame('a'), frame('a')] }))).toContain('two frames have the id "a"')
    // A frame without an id is frame-N by its place, so frame-2 named twice is caught
    expect(error(JSON.stringify({ frames: [{ id: 'frame-2' }, {}] }))).toContain('"frame-2"')
    expect(error(JSON.stringify({ frames: Array.from({ length: DESIGN_MAX_FRAMES + 1 }, (_, i) => frame(`f${i}`)) }))).toContain(`at most ${DESIGN_MAX_FRAMES}`)
  })
})

describe('applyDesignToolEdits', () => {
  it('tells frame paths from quoted text', () => {
    expect(isDesignFramePath('frames.post-2')).toBe(true)
    expect(isDesignFramePath(' frames.post-2.elements[name=headline].fontSize ')).toBe(true)
    expect(isDesignFramePath('"frames": [')).toBe(false)
    expect(applyDesignToolEdits(SPEC, [{ old: '"Posts"', new: '"Ads"' }])).toBeNull()
  })

  it('sets one value by path, as JSON or as text', () => {
    const result = applyDesignToolEdits(SPEC, [
      { old: 'frames.post-2.elements[name=headline].fontSize', new: '96' },
      { old: 'frames.post-2.elements[name=headline].text', new: 'Launch day' },
    ])
    expect(result?.ok).toBe(true)
    if (!result?.ok) return
    expect(result.changedFrames).toEqual(['post-2'])
    expect(changedDesignFrames(SPEC, result.spec)).toEqual(['post-2'])
    const el = (result.spec.frames as typeof SPEC.frames)[1]!.elements[0]!
    expect(el.fontSize).toBe(96)
    expect(el.text).toBe('Launch day')
  })

  it('replaces, removes and adds frames by id', () => {
    const result = applyDesignToolEdits(SPEC, [
      { old: 'frames.post-1', new: JSON.stringify({ name: 'Cover', preset: 'story' }) },
      { old: 'frames.post-3', new: '' },
      { old: 'frames.post-4', new: JSON.stringify({ id: 'other', preset: 'story' }) },
    ])
    expect(result?.ok).toBe(true)
    if (!result?.ok) return
    const frames = result.spec.frames as { id: string; name?: string }[]
    expect(frames.map((f) => f.id)).toEqual(['post-1', 'post-2', 'post-4'])
    expect(frames[0]!.name).toBe('Cover')
  })

  it('refuses a mix, a frame that is not an object, and a frame that is not there', () => {
    const mixed = applyDesignToolEdits(SPEC, [{ old: 'frames.post-1.name', new: 'x' }, { old: '"Posts"', new: '"Ads"' }])
    expect(mixed).toMatchObject({ ok: false })
    expect(mixed && !mixed.ok && mixed.error).toContain('mix of frame edits')
    expect(applyDesignToolEdits(SPEC, [{ old: 'frames.post-1', new: '[1]' }])).toMatchObject({ ok: false })
    expect(applyDesignToolEdits(SPEC, [{ old: 'frames.post-9.name', new: 'x' }])).toMatchObject({ ok: false })
  })
})
