import { describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { compileCanvasSpec } from '../canvas-spec'
import { renderFrameSvg } from '../canvas-svg'
import { buildPptx } from '../canvas-pptx'
import { contrastRatio, designCheckText, measureDesignCanvas, minTextSize } from '../design-rules'
import { applyDesignFrameEdits, changedDesignFrames, designFrameId } from '../design-edits'

const post = (id: string, headline: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Post ${id}`,
  preset: 'social-square',
  background: '#0F172A',
  elements: [
    { type: 'text', name: 'headline', text: headline, x: 96, y: 120, w: 888, h: 200, fontSize: 72, bold: true, color: '#FFFFFF' },
    { type: 'text', name: 'body', text: 'Launching 1 December', x: 96, y: 360, w: 888, h: 80, fontSize: 36, color: '#CBD5E1' },
  ],
  ...extra,
})

const LAUNCH = {
  title: 'Launch posts',
  frames: [post('post-1', 'Meet Nexgile Code'), post('post-2', 'Your agent, offline'), post('post-3', 'Ships 1 Dec')],
}

describe('design frames', () => {
  it('compiles frame ids from the spec, else by place', () => {
    const canvas = compileCanvasSpec({ frames: [{ id: 'hero', preset: 'desktop' }, { preset: 'mobile' }] }, 'design')
    expect(canvas.frames.map((f) => f.id)).toEqual(['hero', 'frame-2'])
    expect(canvas.frames[1]!.width).toBe(390)
    expect(designFrameId({}, 4)).toBe('frame-5')
  })

  it('draws an element in its own font family, in SVG and PowerPoint', () => {
    const canvas = compileCanvasSpec(
      { frames: [{ id: 'a', preset: 'social-square', elements: [{ type: 'text', text: 'Hi', fontFamily: 'Georgia, serif', x: 100, y: 100, w: 400, h: 100 }] }] },
      'design',
    )
    expect(renderFrameSvg(canvas.frames[0]!, { fontFamily: canvas.theme.fontFamily })).toContain('font-family:Georgia, serif')
    const files = unzipSync(buildPptx(canvas, { rasters: new Map() }))
    expect(strFromU8(files['ppt/slides/slide1.xml']!)).toContain('typeface="Georgia"')
  })

  it('a three-frame design exports one PowerPoint slide per frame', () => {
    const canvas = compileCanvasSpec(LAUNCH, 'design')
    const files = unzipSync(buildPptx(canvas, { rasters: new Map() }))
    const slides = Object.keys(files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    expect(slides).toHaveLength(3)
  })
})

describe('design rules', () => {
  it('a clean design has no findings', () => {
    const canvas = compileCanvasSpec(LAUNCH, 'design')
    expect(measureDesignCanvas(canvas)).toEqual([])
    expect(designCheckText(1, canvas, [])).toBe('Design check of version 1: 3 frames (1080×1080), no findings. Do not check the design further unless the person asks.')
  })

  it('text at 9 px on a 1080×1080 frame is a text-size finding', () => {
    const canvas = compileCanvasSpec(
      { frames: [post('post-1', 'Hi', { elements: [{ type: 'text', name: 'tiny', text: 'Terms apply', x: 96, y: 900, w: 400, h: 40, fontSize: 9, color: '#FFFFFF' }] })] },
      'design',
    )
    const findings = measureDesignCanvas(canvas)
    expect(findings).toHaveLength(1)
    expect(findings[0]!.kind).toBe('text-size')
    expect(findings[0]!.frameId).toBe('post-1')
    expect(findings[0]!.text).toContain('"tiny" at 9 px')
    expect(minTextSize({ width: 1080, height: 1080 })).toBe(20)
    expect(minTextSize({ width: 390, height: 844 })).toBe(12)
  })

  it('a text box too short for its lines is a text-fit finding; a tight box whose last line shows is not', () => {
    const canvas = compileCanvasSpec(
      {
        frames: [
          post('post-1', 'Hi', {
            elements: [
              // A real model's footnote: 80 characters at 28 px wrap to two lines in 920 px; 44 px holds one
              { type: 'text', name: 'footnote', text: 'Doors open 7am. Fresh sourdough, cardamom buns, and the first loaves still warm.', x: 80, y: 900, w: 920, h: 44, fontSize: 28, color: '#FFFFFF' },
              // Three lines of 106 px in 300 px: the last line's glyphs show
              { type: 'text', name: 'headline', text: 'A second\nmarket stall\nof our own.', x: 80, y: 168, w: 700, h: 300, fontSize: 104, weight: 800, lineHeight: 1.02, color: '#FFFFFF' },
            ],
          }),
        ],
      },
      'design',
    )
    const findings = measureDesignCanvas(canvas)
    expect(findings.map((f) => f.kind)).toEqual(['text-fit'])
    expect(findings[0]!.text).toContain('"footnote" needs about 2 lines, its 44 px box holds 1')
    expect(findings[0]!.text).not.toContain('headline')
  })

  it('finds text in the margin, low contrast, too many fonts and images with no alt', () => {
    const canvas = compileCanvasSpec(
      {
        frames: [
          {
            id: 'a',
            preset: 'social-square',
            background: '#FFFFFF',
            elements: [
              { type: 'text', name: 'edge', text: 'Edge', x: 10, y: 200, w: 300, h: 60, fontSize: 32, color: '#111111' },
              { type: 'text', name: 'pale', text: 'Pale', x: 200, y: 300, w: 300, h: 60, fontSize: 32, color: '#DDDDDD' },
              { type: 'text', name: 'f1', text: 'One', x: 200, y: 400, w: 300, h: 60, fontSize: 32, color: '#111111', fontFamily: 'Georgia' },
              { type: 'text', name: 'f2', text: 'Two', x: 200, y: 500, w: 300, h: 60, fontSize: 32, color: '#111111', fontFamily: 'Courier New' },
              { type: 'text', name: 'f3', text: 'Three', x: 200, y: 600, w: 300, h: 60, fontSize: 32, color: '#111111', fontFamily: 'Impact' },
              { type: 'image', name: 'photo', src: 'data:image/png;base64,AAAA', x: 600, y: 600, w: 200, h: 200 },
            ],
          },
        ],
      },
      'design',
    )
    const kinds = measureDesignCanvas(canvas).map((f) => f.kind)
    expect(kinds).toEqual(['safe-area', 'contrast', 'alt', 'fonts'])
    const text = designCheckText(2, canvas, measureDesignCanvas(canvas))
    expect(text).toStartWith('Design check of version 2: 1 frame, 4 findings. Version 2 is saved as it is; nothing was blocked.')
    expect(text).toContain('"pale" #DDDDDD on #FFFFFF is 1.36:1, needs 3:1')
  })

  it('reads text on a filled shape against the shape', () => {
    const canvas = compileCanvasSpec(
      {
        frames: [
          {
            id: 'a',
            preset: 'social-square',
            background: '#FFFFFF',
            elements: [
              { type: 'shape', shape: 'rect', x: 80, y: 80, w: 920, h: 300, fill: '#1E3A8A' },
              { type: 'text', name: 'on-blue', text: 'White on blue', x: 120, y: 120, w: 800, h: 100, fontSize: 40, color: '#FFFFFF' },
            ],
          },
        ],
      },
      'design',
    )
    expect(measureDesignCanvas(canvas)).toEqual([])
    expect(contrastRatio('#FFFFFF', '#000000')).toBe(21)
  })
})

describe('frame-targeted edits', () => {
  it('"make the second frame\'s headline bigger" changes only that frame', () => {
    const result = applyDesignFrameEdits(LAUNCH, [{ frame: 'post-2', set: { 'elements[name=headline].fontSize': 96 } }])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.changedFrames).toEqual(['post-2'])
    expect(changedDesignFrames(LAUNCH, result.spec)).toEqual(['post-2'])
    const frames = result.spec.frames as Array<{ elements: Array<{ fontSize: number }> }>
    expect(frames[1]!.elements[0]!.fontSize).toBe(96)
    expect(frames[0]).toEqual(LAUNCH.frames[0] as never)
    expect(frames[2]).toEqual(LAUNCH.frames[2] as never)
    // The original is untouched.
    expect(LAUNCH.frames[1]!.elements[0]!.fontSize).toBe(72)
  })

  it('replaces, adds after and removes frames by id, keeping default ids stable', () => {
    const spec = { frames: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }
    const removed = applyDesignFrameEdits(spec, [{ frame: 'frame-1', remove: true }])
    expect(removed.ok && (removed.spec.frames as Array<{ id?: string; name: string }>).map((f) => `${f.id}:${f.name}`)).toEqual(['frame-2:B', 'frame-3:C'])
    const added = applyDesignFrameEdits(spec, [{ add: { id: 'story', name: 'Story' }, after: 'frame-1' }])
    expect(added.ok && (added.spec.frames as Array<{ name: string }>).map((f) => f.name)).toEqual(['A', 'Story', 'B', 'C'])
    expect(added.ok && compileCanvasSpec(added.spec, 'design').frames.map((f) => f.id)).toEqual(['frame-1', 'story', 'frame-2', 'frame-3'])
    const replaced = applyDesignFrameEdits({ frames: [{ id: 'x', name: 'Old' }] }, [{ frame: 'x', replace: { name: 'New' } }])
    expect(replaced.ok && replaced.spec.frames).toEqual([{ name: 'New', id: 'x' }])
  })

  it('refuses unknown frames, bad paths and id changes', () => {
    expect(applyDesignFrameEdits(LAUNCH, [{ frame: 'nope', set: { background: '#000000' } }]).ok).toBe(false)
    expect(applyDesignFrameEdits(LAUNCH, [{ frame: 'post-1', set: { 'elements[name=missing].fontSize': 9 } }]).ok).toBe(false)
    expect(applyDesignFrameEdits(LAUNCH, [{ frame: 'post-1', set: { 'elements..x': 9 } }]).ok).toBe(false)
    expect(applyDesignFrameEdits(LAUNCH, [{ frame: 'post-1', set: { id: 'other' } }]).ok).toBe(false)
    expect(applyDesignFrameEdits({ elements: [] }, [{ frame: 'frame-1', set: { x: 1 } }]).ok).toBe(false)
  })
})
