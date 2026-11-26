import { describe, expect, it } from 'bun:test'
import { ARTIFACT_FRAME_CSP, ARTIFACT_FRAME_POLICY_ATTRIBUTE, IN_PAGE_LINKS_SCRIPT, stripArtifactFramePolicy, withArtifactFramePolicy } from '../frame-policy'
import { injectCapabilityShim, stripCapabilityShim } from '../capabilities'
import { ARTIFACT_FRAME_CSP as EXPORTED_FRAME_CSP, EXPORT_CSP_INLINE_SCRIPTS } from '../../export'

const POLICY = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_FRAME_CSP}" ${ARTIFACT_FRAME_POLICY_ATTRIBUTE}="">`
/** The policy, then the in-page links script a frame that runs scripts gets. */
const META = POLICY + IN_PAGE_LINKS_SCRIPT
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
