import { createHash } from 'node:crypto'
import { describe, expect, it } from 'bun:test'
import { ARTIFACT_FRAME_CSP, ARTIFACT_FRAME_POLICY_ATTRIBUTE, artifactDocumentKitUrl, IN_PAGE_LINKS_SCRIPT, IN_PAGE_LINKS_SCRIPT_HASH, rewriteKitUrls, setArtifactDocumentKitOrigin, setArtifactFrameKitOrigin, stripArtifactFramePolicy, withArtifactFramePolicy } from '../frame-policy'
import { injectCapabilityShim, stripCapabilityShim } from '../capabilities'
import { PAGE_PICK_SCRIPT, PAGE_PICK_SCRIPT_HASH } from '../page-pick'
import { ARTIFACT_FRAME_CSP as EXPORTED_FRAME_CSP, EXPORT_CSP_INLINE_SCRIPTS } from '../../export'

const POLICY = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_FRAME_CSP}" ${ARTIFACT_FRAME_POLICY_ATTRIBUTE}="">`
/** The policy, then the in-page links and edit-in-place scripts a frame that runs scripts gets. */
const META = POLICY + IN_PAGE_LINKS_SCRIPT + PAGE_PICK_SCRIPT
const PAGE = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Board</title>\n<script>var mine = 1</script>\n</head>\n<body><p>Hi</p></body>\n</html>\n'

/** The policy's directives, as a map of name to sources. */
function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(';').map(part => part.trim().split(/\s+/)).filter(words => words[0]).map(([name, ...sources]) => [name!, sources]))
}

describe('the no-network policy of an html artifact frame (ART-60)', () => {
  it('lets in only the page, the kit and data:/blob: pictures and media', () => {
    const policy = directives(ARTIFACT_FRAME_CSP)
    expect(policy.get('default-src')).toEqual(["'none'"])
    expect(policy.get('connect-src')).toEqual(["'none'"])
    expect(policy.get('frame-src')).toEqual(["'none'"])
    expect(policy.get('form-action')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'none'"])
    expect(policy.get('script-src')).toEqual(["'unsafe-inline'", 'kit:'])
    expect(policy.get('style-src')).toEqual(["'unsafe-inline'", 'kit:'])
    expect(policy.get('font-src')).toEqual(['kit:', 'data:'])
    expect(policy.get('img-src')).toEqual(['data:', 'blob:'])
    // No source anywhere names the network
    for (const [name, sources] of policy) {
      for (const source of sources) expect(`${name} ${source}`).not.toMatch(/https?:|wss?:|\*|'self'/)
    }
    // Listed beside the export policies, one source for both
    expect(EXPORTED_FRAME_CSP).toBe(ARTIFACT_FRAME_CSP)
    expect(directives(EXPORT_CSP_INLINE_SCRIPTS).get('connect-src')).toEqual(policy.get('connect-src'))
  })

  it('goes first in the document, after the doctype, before the page\'s own <html> and <head>', () => {
    const framed = withArtifactFramePolicy(PAGE)
    expect(framed).toBe(`<!doctype html>${META}\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Board</title>\n<script>var mine = 1</script>\n</head>\n<body><p>Hi</p></body>\n</html>\n`)
    // Before an image the page puts ahead of its <head> tag, which would close the head
    const early = '<!DOCTYPE html><html><img src="https://example.com/x.png"><head></head></html>'
    expect(withArtifactFramePolicy(early).indexOf(META)).toBeLessThan(withArtifactFramePolicy(early).indexOf('<img'))
    // Leading white space and comments stay before it, so the doctype is still the first thing
    expect(withArtifactFramePolicy('  <!-- made by the agent -->\n<!DOCTYPE html><p>x</p>')).toBe(`  <!-- made by the agent -->\n<!DOCTYPE html>${META}<p>x</p>`)
    // A page with no doctype or <html> gets it at the very start
    expect(withArtifactFramePolicy('<p>bare</p>')).toBe(`${META}<p>bare</p>`)
    expect(withArtifactFramePolicy('')).toBe(META)
  })

  it('stays ahead of the capability bridge, and both are taken out of what the page saves', () => {
    const framed = withArtifactFramePolicy(injectCapabilityShim(PAGE, ['artifact']))
    expect(framed.indexOf(META)).toBeLessThan(framed.indexOf('data-nexgile-capabilities'))
    expect(stripCapabilityShim(framed)).toBe(PAGE)
    // As the DOM serializes it (outerHTML): the policy first in the head
    const serialized = PAGE.replace('<head>', `<head>${META}<script data-nexgile-capabilities="shim">(function(){})()</script>`)
    expect(stripCapabilityShim(serialized)).toBe(PAGE)
    expect(stripArtifactFramePolicy(withArtifactFramePolicy(PAGE))).toBe(PAGE)
  })

  it('leaves the page\'s own policy alone: policies only add up, so it can only tighten the frame', () => {
    const own = PAGE.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="img-src *">')
    const framed = withArtifactFramePolicy(own)
    expect(framed).toContain('content="img-src *"')
    expect(framed.indexOf(META)).toBeLessThan(framed.indexOf('content="img-src *"'))
  })
})

describe('Open in browser: the kit from the app\'s 127.0.0.1 server', () => {
  const KIT_PAGE = '<!doctype html><html><head><script src="kit:chart.js"></script><link rel="stylesheet" href=\'kit:/fonts/fraunces.css\'><style>@import "kit:styles/editorial.css"; .x { background: url( kit:img.png) }</style></head><body><p>See kit: docs</p></body></html>'

  it('loads the kit from the server and allows that origin where the policy allowed kit:', () => {
    setArtifactFrameKitOrigin('http://127.0.0.1:51234')
    try {
      const framed = withArtifactFramePolicy(KIT_PAGE)
      expect(framed).toContain('src="http://127.0.0.1:51234/kit/chart.js"')
      expect(framed).toContain("href='http://127.0.0.1:51234/kit/fonts/fraunces.css'")
      expect(framed).toContain('@import "http://127.0.0.1:51234/kit/styles/editorial.css"')
      expect(framed).toContain('url( http://127.0.0.1:51234/kit/img.png)')
      // Words that are no URL stay as written
      expect(framed).toContain('<p>See kit: docs</p>')
      const policy = /content="([^"]+)"/.exec(framed)![1]!
      expect(policy).not.toMatch(/(^|\s)kit:/)
      expect(directives(policy).get('script-src')).toEqual(["'unsafe-inline'", 'http://127.0.0.1:51234'])
      expect(directives(policy).get('font-src')).toEqual(['http://127.0.0.1:51234', 'data:'])
      expect(directives(policy).get('connect-src')).toEqual(["'none'"])
      // What the page saves loses the policy as before, and names the kit as it did
      expect(stripArtifactFramePolicy(framed)).not.toContain(ARTIFACT_FRAME_POLICY_ATTRIBUTE)
      expect(stripArtifactFramePolicy(framed)).toContain('src="kit:chart.js"')
      expect(stripArtifactFramePolicy(framed)).not.toContain('127.0.0.1')
    } finally {
      setArtifactFrameKitOrigin(null)
    }
    // The app's own window: the page as it was
    expect(withArtifactFramePolicy(KIT_PAGE)).toContain('src="kit:chart.js"')
  })

  it('takes only an http(s) origin', () => {
    for (const bad of ['javascript:alert(1)', 'http://127.0.0.1:1/path', 'http://a b', 'http://x" onload="y']) {
      setArtifactFrameKitOrigin(bad)
      expect(withArtifactFramePolicy(KIT_PAGE)).toContain('src="kit:chart.js"')
    }
    setArtifactFrameKitOrigin(null)
    expect(rewriteKitUrls('<script src="KIT://chart.js">', 'http://h/kit/')).toBe('<script src="http://h/kit/chart.js">')
  })
})

describe('in-page links in a srcdoc frame', () => {
  const LINKS = '<!doctype html><html><head><title>x</title></head><body><nav><a href="#pricing">Pricing</a><a href="https://example.com/#x">Out</a></nav><section id="pricing"></section></body></html>'

  it('a frame that runs scripts gets the listener after the policy, and the links stay as written', () => {
    const framed = withArtifactFramePolicy(LINKS)
    expect(framed.indexOf(POLICY)).toBeLessThan(framed.indexOf(IN_PAGE_LINKS_SCRIPT))
    expect(framed).toContain('<a href="#pricing">')
    expect(stripArtifactFramePolicy(framed)).toBe(LINKS)
  })

  it('a frame with no scripts gets its #links pointed at the srcdoc document, and nothing else changes', () => {
    const framed = withArtifactFramePolicy(LINKS, { scripts: false })
    expect(framed).not.toContain(IN_PAGE_LINKS_SCRIPT)
    expect(framed).toContain('<a href="about:srcdoc#pricing">')
    expect(framed).toContain('<a href="https://example.com/#x">')
    expect(framed.startsWith(`<!doctype html>${POLICY}`)).toBe(true)
  })
})

describe('a page without scripts whose parts the person points at (Edit in place, Comment)', () => {
  /** The hash a policy names a script by: of the text between its tags. */
  const hashOf = (tag: string) => `sha256-${createHash('sha256').update(tag.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, ''), 'utf8').digest('base64')}`

  it('the hashes are those of the two scripts the viewer adds', () => {
    expect(PAGE_PICK_SCRIPT_HASH).toBe(hashOf(PAGE_PICK_SCRIPT))
    expect(IN_PAGE_LINKS_SCRIPT_HASH).toBe(hashOf(IN_PAGE_LINKS_SCRIPT))
  })

  it('lets those two run and nothing of the page, and keeps every other rule', () => {
    const framed = withArtifactFramePolicy(PAGE, { scripts: 'viewer' })
    const policy = directives(/content="([^"]+)"/.exec(framed)![1]!)
    expect(policy.get('script-src')).toEqual([`'${IN_PAGE_LINKS_SCRIPT_HASH}'`, `'${PAGE_PICK_SCRIPT_HASH}'`])
    const others = directives(ARTIFACT_FRAME_CSP)
    others.delete('script-src')
    policy.delete('script-src')
    expect(policy).toEqual(others)
    // The policy is still the first element, with the two scripts after it
    expect(framed.indexOf('<meta http-equiv')).toBe('<!doctype html>'.length)
    expect(framed.indexOf(IN_PAGE_LINKS_SCRIPT)).toBeLessThan(framed.indexOf(PAGE_PICK_SCRIPT))
    expect(framed.indexOf(PAGE_PICK_SCRIPT)).toBeLessThan(framed.indexOf('var mine = 1'))
    expect(stripArtifactFramePolicy(framed)).toBe(PAGE)
  })

  it('names the frames origin where the kit comes from it, as every frame does', () => {
    try {
      setArtifactFrameKitOrigin('https://frames.example.test')
      const policy = directives(/content="([^"]+)"/.exec(withArtifactFramePolicy(PAGE, { scripts: 'viewer' }))![1]!)
      expect(policy.get('style-src')).toEqual(["'unsafe-inline'", 'https://frames.example.test'])
      expect(policy.get('script-src')).toEqual([`'${IN_PAGE_LINKS_SCRIPT_HASH}'`, `'${PAGE_PICK_SCRIPT_HASH}'`])
    } finally {
      setArtifactFrameKitOrigin(null)
    }
  })
})

describe('artifactDocumentKitUrl (WEB-13)', () => {
  it('names kit: by default (the desktop app), the origin\'s /kit/ once set, and ignores what is not an origin', () => {
    try {
      expect(artifactDocumentKitUrl('fonts/fraunces.css')).toBe('kit:fonts/fraunces.css')
      setArtifactDocumentKitOrigin('https://frames.example.test')
      expect(artifactDocumentKitUrl('fonts/fraunces.css')).toBe('https://frames.example.test/kit/fonts/fraunces.css')
      // The frames' own kit origin is a separate setting: Open in browser sets that one only
      setArtifactFrameKitOrigin(null)
      expect(artifactDocumentKitUrl('fonts/x.woff2')).toBe('https://frames.example.test/kit/fonts/x.woff2')
      for (const bad of ['https://frames.example.test/path', 'frames.example.test', 'https://a.test"', '']) {
        setArtifactDocumentKitOrigin(bad)
        expect(artifactDocumentKitUrl('kit.css')).toBe('kit:kit.css')
      }
    } finally {
      setArtifactDocumentKitOrigin(null)
    }
  })

  it('Open in browser (the frames\' kit origin alone) leaves the app document on kit:', () => {
    try {
      setArtifactFrameKitOrigin('http://127.0.0.1:4100')
      expect(artifactDocumentKitUrl('fonts/fraunces.css')).toBe('kit:fonts/fraunces.css')
    } finally {
      setArtifactFrameKitOrigin(null)
    }
  })
})
