/** EVR-1: what a browser needs to install the web app, and that every picture it names is there in the size it says. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PUBLIC = join(import.meta.dir, '../../public')
const manifest = JSON.parse(readFileSync(join(PUBLIC, 'manifest.json'), 'utf8')) as { id: string; name: string; short_name: string; start_url: string; scope: string; display: string; icons: Array<{ src: string; sizes: string; type: string; purpose: string }> }

/** The width and the height, from the header of the file. */
function pngSize(name: string): string {
  const file = readFileSync(join(PUBLIC, name))
  expect(file.subarray(1, 4).toString('latin1')).toBe('PNG')
  return `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`
}

describe('the web app as an app', () => {
  test('has a name for the Home Screen, opens at the first page in a window of its own, and keeps one identity', () => {
    expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' })
    // a longer one is cut below the icon of a phone
    expect(manifest.short_name.length).toBeLessThanOrEqual(12)
  })

  test('its icons are there: one to show as it is and one that a phone cuts to its own shape, each in both sizes', () => {
    expect(manifest.icons.map((i) => `${i.purpose} ${i.sizes}`)).toEqual(['any 192x192', 'any 512x512', 'maskable 192x192', 'maskable 512x512'])
    for (const icon of manifest.icons) expect(pngSize(icon.src.slice(1))).toBe(icon.sizes)
  })

  test('the pictures that the messages and an iPhone use are there', () => {
    expect(pngSize('badge-96.png')).toBe('96x96')
    expect(pngSize('apple-touch-icon.png')).toBe('180x180')
  })

  test('the page names the manifest', () => {
    const html = readFileSync(join(import.meta.dir, '../../index.html'), 'utf8')
    expect(html).toContain('<link rel="manifest" href="/manifest.json" />')
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />')
  })
})
