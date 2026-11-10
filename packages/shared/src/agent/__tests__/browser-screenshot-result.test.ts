import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browserScreenshotResult, TEXT_ONLY_SCREENSHOT } from '../browser-screenshot-result.ts'

const PNG = Buffer.from('fake-png-data')
const image = { data: PNG.toString('base64'), mimeType: 'image/png', sizeBytes: PNG.length }

describe('browserScreenshotResult (BRW-15)', () => {
  it('gives a model that sees images the picture', () => {
    const shot = browserScreenshotResult({ text: 'Screenshot captured', image, vision: { seesImages: true, model: 'm' } })
    expect(shot).toEqual({ text: 'Screenshot captured', image: { data: image.data, mimeType: 'image/png' }, textOnly: false })
  })

  it('gives the picture when nothing says what the model sees', () => {
    expect(browserScreenshotResult({ text: 't', image, vision: undefined }).image).toBeDefined()
  })

  it('keeps the picture from a text-only model and saves it for the person', () => {
    const dir = mkdtempSync(join(tmpdir(), 'brw15-shot-'))
    try {
      const shot = browserScreenshotResult({ text: 'Screenshot captured', image, vision: { seesImages: false, model: 'm' }, sessionPath: dir })
      expect(shot.image).toBeUndefined()
      expect(shot.textOnly).toBe(true)
      expect(shot.text.endsWith(TEXT_ONLY_SCREENSHOT)).toBe(true)
      const saved = /Saved screenshot: (\S+)/.exec(shot.text)?.[1]
      expect(saved && existsSync(saved)).toBe(true)
      expect(readFileSync(saved!)).toEqual(PNG)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('saves the file for a model that sees images only when asked (Pi shows it from the file)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'brw15-shot-'))
    try {
      const plain = browserScreenshotResult({ text: 't', image, vision: { seesImages: true, model: 'm' }, sessionPath: dir })
      expect(plain.text).toBe('t')
      const saved = browserScreenshotResult({ text: 't', image, vision: { seesImages: true, model: 'm' }, sessionPath: dir, save: true })
      expect(saved.text).toContain('Saved screenshot: ')
      expect(saved.image).toBeDefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
