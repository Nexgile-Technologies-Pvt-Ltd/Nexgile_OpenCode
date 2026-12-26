import { describe, expect, it } from 'bun:test'
import {
  ArtifactCapabilityRateLimiter,
  CAPABILITY_DOWNLOAD_MAX_BYTES,
  CAPABILITY_PROTOCOL,
  CAPABILITY_PUBLISH_MAX_BYTES,
  capabilitiesInContent,
  capabilityAccess,
  capabilityResultMessage,
  capabilityShimScript,
  capabilityState,
  declaredCapabilities,
  injectCapabilityShim,
  parseCapabilityCall,
  resolveCapabilityCall,
  safeFileName,
  stripCapabilityShim,
  validateOfferArgs,
  validatePublishArgs,
} from '../capabilities.ts'
import { setArtifactFrameKitOrigin, withArtifactFramePolicy } from '../frame-policy.ts'

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="nexgile-capabilities" content="artifact, downloads">
<title>Packing list</title>
<script>var mine = 1</script>
</head>
<body><ul><li><input type="checkbox"> Passport</li></ul></body>
</html>`

describe('declared capabilities', () => {
  it('reads the meta tag, in any attribute order, case and separator', () => {
    expect(capabilitiesInContent(PAGE)).toEqual(['artifact', 'downloads'])
    expect(capabilitiesInContent(`<meta content='downloads' NAME='Nexgile-Capabilities'>`)).toEqual(['downloads'])
    expect(capabilitiesInContent('<meta name="nexgile-capabilities" content="files camera artifact db">')).toEqual(['artifact', 'db', 'files'])
  })

  it('declares nothing without the tag, or for a type that is not a page', () => {
    expect(capabilitiesInContent('<html><head><meta name="description" content="artifact"></head></html>')).toEqual([])
    expect(declaredCapabilities({ type: 'doc' }, PAGE)).toEqual([])
  })

  it('adds what the record declares', () => {
    expect(declaredCapabilities({ type: 'html', capabilities: ['downloads'] }, '<p>hi</p>')).toEqual(['downloads'])
    expect(declaredCapabilities({ type: 'html', capabilities: ['nope'] }, PAGE)).toEqual(['artifact', 'downloads'])
  })
})

describe('the person\'s answers', () => {
  it('never asks for read; asks for the rest until answered', () => {
    expect(capabilityAccess({}, 'artifact', 'read')).toBe('allowed')
    expect(capabilityAccess({}, 'artifact', 'publish')).toBe('ask')
    expect(capabilityAccess({}, 'downloads', 'offer')).toBe('ask')
    const allowed = { capabilityGrants: { artifact: { allowed: true, at: 'now' } } }
    const denied = { capabilityGrants: { artifact: { allowed: false, at: 'now' } } }
    expect(capabilityAccess(allowed, 'artifact', 'publish')).toBe('allowed')
    expect(capabilityAccess(denied, 'artifact', 'publish')).toBe('denied')
    // A no keeps the page working read-only
    expect(capabilityAccess(denied, 'artifact', 'read')).toBe('allowed')
    expect(capabilityState(denied, 'artifact')).toBe('denied')
    expect(capabilityState(denied, 'downloads')).toBe('ask')
  })
})

describe('bridge messages', () => {
  it('parses a well-formed call and nothing else', () => {
    expect(parseCapabilityCall({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1, name: 'artifact', method: 'read' })).toEqual({ call: 1, name: 'artifact', method: 'read', args: [] })
    expect(parseCapabilityCall({ protocol: 'craft-pages/v1', type: 'call', call: 1, name: 'artifact', method: 'read' })).toBeNull()
    expect(parseCapabilityCall({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 0, name: 'artifact', method: 'read' })).toBeNull()
    expect(parseCapabilityCall({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1.5, name: 'artifact', method: 'read' })).toBeNull()
    expect(parseCapabilityCall({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1, name: 'x'.repeat(33), method: 'read' })).toBeNull()
    expect(parseCapabilityCall({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1, name: 'artifact', method: 'read', args: 'no' })).toBeNull()
    expect(parseCapabilityCall({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1, name: 'artifact', method: 'read', args: [1, 2, 3, 4, 5] })).toBeNull()
    expect(parseCapabilityCall(null)).toBeNull()
    expect(parseCapabilityCall([])).toBeNull()
  })

  it('refuses a capability the page did not declare, and a function it does not have', () => {
    const undeclared = resolveCapabilityCall(['artifact'], 'downloads', 'offer')
    expect(undeclared.ok).toBe(false)
    if (!undeclared.ok) expect(undeclared.error.code).toBe('not_declared')
    const unknown = resolveCapabilityCall(['artifact'], 'artifact', 'delete')
    expect(!unknown.ok && unknown.error.code).toBe('unknown_method')
    expect(resolveCapabilityCall(['artifact'], 'artifact', 'publish').ok).toBe(true)
  })

  it('answers with the call id', () => {
    expect(capabilityResultMessage(7, { ok: true, value: { version: 2 } })).toEqual({ protocol: CAPABILITY_PROTOCOL, type: 'result', call: 7, ok: true, value: { version: 2 } })
    expect(capabilityResultMessage(8, { ok: false, error: { code: 'busy', message: 'm' } })).toMatchObject({ call: 8, ok: false, error: { code: 'busy' } })
  })
})

describe('arguments', () => {
  it('publish takes a non-empty string of at most 5 MB', () => {
    expect(validatePublishArgs([PAGE]).ok).toBe(true)
    expect(!validatePublishArgs([]).ok).toBe(true)
    expect(!validatePublishArgs(['  ']).ok).toBe(true)
    const big = validatePublishArgs(['x'.repeat(CAPABILITY_PUBLISH_MAX_BYTES + 1)])
    expect(!big.ok && big.error.code).toBe('too_large')
  })

  it('publish leaves out what the viewer added, and names the kit as the page was written, where the kit comes from an address', () => {
    const page = PAGE.replace('<title>', '<link rel="stylesheet" href="kit:ui.css"><script src="kit:icons.js"></script><title>')
    try {
      // The desktop app, then the web app and Open in browser
      for (const origin of [null, 'http://127.0.0.1:5181']) {
        setArtifactFrameKitOrigin(origin)
        const drawn = withArtifactFramePolicy(injectCapabilityShim(page, ['artifact']))
        expect(drawn.includes('href="http://127.0.0.1:5181/kit/ui.css"')).toBe(origin !== null)
        expect(validatePublishArgs([drawn])).toEqual({ ok: true, value: { html: page } })
      }
    } finally {
      setArtifactFrameKitOrigin(null)
    }
  })

  it('offer takes a name, a media type and bytes as text or base64, at most 50 MB', () => {
    const text = validateOfferArgs([{ name: 'list.csv', mime: 'text/csv', bytes: { text: 'a,b\n1,2' } }])
    expect(text).toEqual({ ok: true, value: { name: 'list.csv', mime: 'text/csv', text: 'a,b\n1,2', sizeBytes: 7 } })
    const bytes = validateOfferArgs([{ name: '../../etc/x.bin', mime: '', bytes: { $bytes: 'AAEC' } }])
    expect(bytes).toEqual({ ok: true, value: { name: 'x.bin', mime: 'application/octet-stream', base64: 'AAEC', sizeBytes: 3 } })
    expect(!validateOfferArgs([{ name: 'a', mime: 'not a type', bytes: { text: '' } }]).ok).toBe(true)
    expect(!validateOfferArgs([{ name: '', mime: 'text/plain', bytes: { text: '' } }]).ok).toBe(true)
    expect(!validateOfferArgs([{ name: 'a', mime: 'text/plain', bytes: { $bytes: 'not base64!' } }]).ok).toBe(true)
    expect(!validateOfferArgs([{ name: 'a', mime: 'text/plain', bytes: 42 }]).ok).toBe(true)
    const huge = validateOfferArgs([{ name: 'a', mime: 'text/plain', bytes: { $bytes: 'A'.repeat(Math.ceil((CAPABILITY_DOWNLOAD_MAX_BYTES * 4) / 3) + 8) } }])
    expect(!huge.ok && huge.error.code).toBe('too_large')
  })

  it('keeps a file name to a name', () => {
    expect(safeFileName('C:\\Users\\me\\report.pdf')).toBe('report.pdf')
    expect(safeFileName('...hidden')).toBe('hidden')
    expect(safeFileName('a<b>:c?.txt')).toBe('abc.txt')
    expect(safeFileName('///')).toBe('download')
  })
})

describe('rate limits', () => {
  it('limits calls per artifact per minute, and publish and offer on their own', () => {
    const limiter = new ArtifactCapabilityRateLimiter({ total: 5, publish: 2, offer: 1, reads: 3 })
    expect(limiter.take('a', 'publish', 0)).toBe(true)
    expect(limiter.take('a', 'publish', 1)).toBe(true)
    expect(limiter.take('a', 'publish', 2)).toBe(false)
    expect(limiter.take('a', 'offer', 3)).toBe(true)
    expect(limiter.take('a', 'offer', 4)).toBe(false)
    expect(limiter.take('a', 'add', 5)).toBe(true)
    expect(limiter.take('a', 'set', 6)).toBe(true)
    expect(limiter.take('a', 'delete', 7)).toBe(false)
    // Reads have a budget of their own: the writes did not spend it, and they do not spend the writes'
    expect(limiter.take('a', 'list', 8)).toBe(true)
    expect(limiter.take('a', 'get', 9)).toBe(true)
    expect(limiter.take('a', 'read', 10)).toBe(true)
    expect(limiter.take('a', 'list', 11)).toBe(false)
    // Another artifact has its own budget; a minute later the first has its budget back
    expect(limiter.take('b', 'publish', 8)).toBe(true)
    expect(limiter.take('a', 'publish', 60_002)).toBe(true)
  })
})

describe('the script in the frame', () => {
  it('goes first in the head, before the page\'s own scripts, and only when something is declared', () => {
    const injected = injectCapabilityShim(PAGE, ['artifact'])
    const shim = injected.indexOf('data-nexgile-capabilities')
    expect(shim).toBeGreaterThan(injected.indexOf('<head>'))
    expect(shim).toBeLessThan(injected.indexOf('var mine'))
    expect(injectCapabilityShim(PAGE, [])).toBe(PAGE)
    expect(injectCapabilityShim('<p>bare</p>', ['artifact']).startsWith('<script data-nexgile-capabilities')).toBe(true)
    expect(injectCapabilityShim('<!DOCTYPE html><p>x</p>', ['artifact']).startsWith('<!DOCTYPE html><script')).toBe(true)
  })

  it('is taken out of what the page saves, and the page is otherwise unchanged', () => {
    const injected = injectCapabilityShim(PAGE, ['artifact', 'downloads'])
    expect(stripCapabilityShim(injected)).toBe(PAGE)
    // As the DOM serializes it (outerHTML), attribute value and all
    const serialized = PAGE.replace('<head>', '<head><script data-nexgile-capabilities="shim">(function(){})()</script>')
    expect(stripCapabilityShim(serialized)).toBe(PAGE)
  })

  it('holds no closing script tag and names only what was declared', () => {
    const script = capabilityShimScript(['downloads'])
    expect(script.match(/<\/script>/g)?.length).toBe(1)
    expect(script).toContain('var declared = ["downloads"]')
    expect(script).toContain(CAPABILITY_PROTOCOL)
  })

  it('defines window.nexgile that posts calls and settles them on the answer', async () => {
    const posted: unknown[] = []
    const listeners: Array<(event: { source: unknown; data: unknown }) => void> = []
    const parent = { postMessage: (message: unknown) => posted.push(message) }
    const fakeWindow: Record<string, unknown> = {
      parent,
      addEventListener: (_type: string, listener: (event: { source: unknown; data: unknown }) => void) => listeners.push(listener),
    }
    const body = capabilityShimScript(['artifact']).replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '')
    const document = { doctype: { name: 'html' }, documentElement: { outerHTML: '<html><body>now</body></html>' } }
    new Function('window', 'document', 'btoa', body)(fakeWindow, document, (text: string) => Buffer.from(text, 'binary').toString('base64'))
    const nexgile = fakeWindow.nexgile as { artifact: { publish: (html?: string) => Promise<unknown>; read: () => Promise<unknown> }; capabilities: string[] }
    expect(nexgile.capabilities).toEqual(['artifact'])
    expect(Object.isFrozen(nexgile)).toBe(true)

    const saving = nexgile.artifact.publish()
    expect(posted[0]).toEqual({ protocol: CAPABILITY_PROTOCOL, type: 'call', call: 1, name: 'artifact', method: 'publish', args: ['<!doctype html>\n<html><body>now</body></html>'] })
    // An answer from anything but the parent is ignored
    listeners.forEach(listener => listener({ source: {}, data: { protocol: CAPABILITY_PROTOCOL, type: 'result', call: 1, ok: true, value: 'forged' } }))
    listeners.forEach(listener => listener({ source: parent, data: { protocol: CAPABILITY_PROTOCOL, type: 'result', call: 1, ok: true, value: { version: 2 } } }))
    expect(await saving).toEqual({ version: 2 })

    const reading = nexgile.artifact.read()
    listeners.forEach(listener => listener({ source: parent, data: { protocol: CAPABILITY_PROTOCOL, type: 'result', call: 2, ok: false, error: { code: 'not_declared', message: 'no' } } }))
    const error = await reading.catch((e: unknown) => e) as Error & { code: string }
    expect(error.code).toBe('not_declared')
    expect(error.message).toBe('no')
  })
})
