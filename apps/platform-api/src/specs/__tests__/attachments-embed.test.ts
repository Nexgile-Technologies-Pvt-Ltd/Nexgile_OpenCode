/**
 * EDT-3 step 1: what the inspection reads from an embedded prototype's or video's bytes, the size limit of each type,
 * and what `htmlNetworkReaches` names in a prototype (the hosts it loads from and the network calls of its scripts).
 */
import { describe, expect, test } from 'bun:test'
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_EMBED_TYPES,
  ATTACHMENT_LIMITS,
  ATTACHMENT_STORED_TYPES,
  attachmentMaxBytes,
  HTML_REACHES_MAX,
  isDocumentAttachmentType,
} from '@nexgile/platform-client'
import { OBJECT_CLASSES } from '../../modules/storage/classes.ts'
import { htmlNetworkReaches, htmlTextOf, inspectAttachment, sniffVideo, VIDEO_HEAD_BYTES } from '../attachment-inspect.ts'
import { bytes, mp4, pad, png, webm } from './attachment-fixtures.ts'

const j = (...parts: string[]) => parts.join('')
const GITHUB = j('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8')


const CHECKOUT = bytes(`<!doctype html>
<html><head><title>Checkout</title><style>button{padding:8px}</style></head>
<body><h1>Checkout</h1><button id="pay" onclick="document.getElementById('state').textContent='Paid'">Pay</button>
<p id="state">Not paid</p><script>console.log('ready')</script></body></html>
`)

describe('the types a document takes', () => {
  test('images, an HTML prototype and two video types; the class stores those and the files of comments and items', () => {
    expect([...ATTACHMENT_EMBED_TYPES]).toEqual(['text/html', 'video/mp4', 'video/webm'])
    expect([...ATTACHMENT_STORED_TYPES].sort()).toEqual([...ATTACHMENT_CONTENT_TYPES, ...ATTACHMENT_EMBED_TYPES].sort())
    expect(OBJECT_CLASSES.spec_attachment.contentTypes).toEqual(ATTACHMENT_STORED_TYPES)
    for (const type of ['image/png', 'text/html', 'video/mp4', 'video/webm']) expect({ type, ok: isDocumentAttachmentType(type) }).toEqual({ type, ok: true })
    for (const type of ['application/pdf', 'text/plain', 'image/svg+xml', 'video/quicktime', 'application/xhtml+xml']) expect({ type, ok: isDocumentAttachmentType(type) }).toEqual({ type, ok: false })
  })

  test('each type has its own size limit; the class takes up to the largest', () => {
    expect(attachmentMaxBytes('text/html')).toBe(5 * 1024 * 1024)
    expect(attachmentMaxBytes('video/mp4')).toBe(100 * 1024 * 1024)
    expect(attachmentMaxBytes('video/webm')).toBe(100 * 1024 * 1024)
    expect(attachmentMaxBytes('image/png')).toBe(ATTACHMENT_LIMITS.maxBytes)
    expect(attachmentMaxBytes('application/pdf')).toBe(ATTACHMENT_LIMITS.maxBytes)
    expect(OBJECT_CLASSES.spec_attachment.maxBytes).toBe(ATTACHMENT_LIMITS.maxVideoBytes)
  })
})

describe('an HTML prototype', () => {
  test('a page with scripts passes: they run only in the isolated frame', () => {
    expect(inspectAttachment(CHECKOUT, 'text/html')).toEqual({ ok: true, width: null, height: null })
  })

  test('UTF-8 with a byte order mark passes, and the mark is not part of the text', () => {
    expect(inspectAttachment(bytes([0xef, 0xbb, 0xbf], '<p>Grüße</p>'), 'text/html').ok).toBe(true)
    expect(htmlTextOf(bytes([0xef, 0xbb, 0xbf], '<p>Grüße</p>'))).toBe('<p>Grüße</p>')
  })

  const refused: Array<[string, Uint8Array]> = [
    ['an empty file', new Uint8Array(0)],
    ['a PNG', png(4, 4)],
    ['a ZIP', bytes([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 8, 0], pad(40))],
    ['UTF-16', bytes([0xff, 0xfe], [0x3c, 0, 0x70, 0, 0x3e, 0])],
    ['a NUL byte', bytes('<p>a\u0000b</p>')],
    ['bytes that are not UTF-8', bytes([0x3c, 0x70, 0x3e, 0xc3, 0x28])],
  ]
  for (const [name, b] of refused) {
    test(`${name} is type_not_allowed`, () => {
      expect(inspectAttachment(b, 'text/html')).toEqual({ ok: false, reason: 'type_not_allowed' })
    })
  }

  test('a credential in the page is secret_in_attachment, naming the rule and never the value', () => {
    const verdict = inspectAttachment(bytes(`<script>const token = "${GITHUB}"</script>`), 'text/html')
    expect(verdict.ok).toBe(false)
    expect(verdict).toMatchObject({ reason: 'secret_in_attachment' })
    expect(JSON.stringify(verdict)).not.toContain(GITHUB)
  })

  test('HTML declared as a video is refused', () => {
    expect(inspectAttachment(CHECKOUT, 'video/mp4')).toEqual({ ok: false, reason: 'type_not_allowed' })
  })
})

describe('a video', () => {
  test('MP4 by its ftyp box, WebM by its EBML doctype', () => {
    expect(sniffVideo(mp4())).toBe('video/mp4')
    expect(sniffVideo(mp4('mp42'))).toBe('video/mp4')
    expect(sniffVideo(webm())).toBe('video/webm')
    expect(inspectAttachment(mp4(), 'video/mp4')).toEqual({ ok: true, width: null, height: null })
    expect(inspectAttachment(webm(), 'video/webm')).toEqual({ ok: true, width: null, height: null })
  })

  const refused: Array<[string, Uint8Array, string]> = [
    ['a WebM declared as MP4', webm(), 'video/mp4'],
    ['an MP4 declared as WebM', mp4(), 'video/webm'],
    ['a QuickTime movie declared as MP4', mp4('qt  '), 'video/mp4'],
    ['a Matroska file declared as WebM', webm('matr'), 'video/webm'],
    ['a PNG declared as MP4', png(4, 4), 'video/mp4'],
    ['a few bytes', bytes([0, 0, 0]), 'video/mp4'],
  ]
  for (const [name, b, type] of refused) {
    test(`${name} is type_not_allowed`, () => {
      expect(inspectAttachment(b, type)).toEqual({ ok: false, reason: 'type_not_allowed' })
    })
  }

  test('the inspection reads a video\'s first 64 KB only', () => {
    expect(VIDEO_HEAD_BYTES).toBe(64 * 1024)
  })
})

describe('htmlNetworkReaches', () => {
  test('a self-contained page reaches nothing', () => {
    expect(htmlNetworkReaches(new TextDecoder().decode(CHECKOUT))).toEqual([])
  })

  test('the hosts a page loads from, in order, then the network calls of its scripts', () => {
    const html = `<!doctype html><html><head>
      <script src="https://cdn.tailwindcss.com"></script>
      <link rel="stylesheet" href="//fonts.googleapis.com/css2?family=Inter">
      <style>@import url("https://example.org/a.css"); body { background: url(https://img.example.net/b.png) }</style>
    </head><body>
      <a href="https://docs.example.com">a link to click loads nothing</a>
      <img alt="logo" src="https://pics.example.com/logo.png">
      <script type="module">
        import React from "https://esm.sh/react"
        fetch('/api/v1/me').then((r) => r.json())
        const ws = new WebSocket('wss://live.example.com')
        navigator.sendBeacon('/collect', 'x')
      </script>
    </body></html>`
    expect(htmlNetworkReaches(html)).toEqual([
      'cdn.tailwindcss.com',
      'fonts.googleapis.com',
      'example.org',
      'img.example.net',
      'pics.example.com',
      'esm.sh',
      'fetch()',
      'WebSocket()',
      'sendBeacon()',
    ])
  })

  test('linear in the text: 5 MB crafted to make a backtracking pattern take minutes is read in well under 2 s each', () => {
    const MB5 = 5 * 1024 * 1024
    const fill = (unit: string) => unit.repeat(Math.floor(MB5 / unit.length))
    for (const [name, html] of [
      // unclosed tags (a pattern over `<img[^>]*?…` read to the end of the text from each one: 1 MB took 134 s)
      ['unclosed tags', fill('<img a')],
      ['one tag of spaces', `<img src=${' '.repeat(MB5 - 20)}`],
      ['many attributes', `<img ${fill('a=b ')}`],
      ['css', fill("url(' ")],
      ['imports', fill('import a,')],
      ['from', fill('import from ')],
      ['distinct hosts', Array.from({ length: 200_000 }, (_, i) => `<img src=//h${i}.example>`).join('')],
    ] as const) {
      const started = performance.now()
      const reaches = htmlNetworkReaches(html)
      const ms = performance.now() - started
      expect({ name, fast: ms < 2_000, at_most: reaches.length <= HTML_REACHES_MAX }).toEqual({ name, fast: true, at_most: true })
    }
  })

  test('only addresses a page loads are named: a link to click, text that mentions an address and a word with import inside are not', () => {
    expect(htmlNetworkReaches(`<p>Read it from "https://docs.example.com" today</p><a href="https://x.example.com">x</a><p>reimport "https://y.example.com"</p>`)).toEqual([])
    expect(htmlNetworkReaches(`<script type="module">export { a } from 'https://cdn.example.com/a.js'; import('//dyn.example.com/b.js')</script>`)).toEqual(['cdn.example.com', 'dyn.example.com'])
    expect(htmlNetworkReaches(`<IMG SRC="HTTPS://Pics.Example.COM/a.png"><Link Rel=stylesheet HREF=//CSS.example.com/a.css>`)).toEqual(['pics.example.com', 'css.example.com'])
    // addresses no browser would load
    expect(htmlNetworkReaches(`<img src="https://"><img src="https://:80/x"><img src="//">`)).toEqual([])
  })

  test('a host is named once, and at most ten entries are given', () => {
    const many = Array.from({ length: 30 }, (_, i) => `<img src="https://h${i}.example.com/a.png"><img src="https://h${i}.example.com/b.png">`).join('')
    const reaches = htmlNetworkReaches(`${many}<script>fetch('x')</script>`)
    expect(reaches.length).toBe(HTML_REACHES_MAX)
    expect(new Set(reaches).size).toBe(reaches.length)
    expect(reaches[0]).toBe('h0.example.com')
  })

  test('relative addresses and data URLs are not the network', () => {
    expect(htmlNetworkReaches('<img src="data:image/png;base64,AAAA"><img src="logo.png"><script src="./app.js"></script>')).toEqual([])
  })
})
