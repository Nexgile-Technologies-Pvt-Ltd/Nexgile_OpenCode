import { describe, expect, it } from 'bun:test'
import { isSafeHref, isSafeImageSrc } from '../links.ts'
import { isPastedAddress, specEditorExtensions } from '../schema.ts'

describe('which addresses in pasted text become links', () => {
  it('one with a scheme, www. or an email address; the name of a file never does', () => {
    for (const address of ['https://eclipse.dev/ditto', 'http://localhost:8080', 'www.eclipse.dev', 'mailto:team@acme.test', 'team@acme.test']) expect([address, isPastedAddress(address)]).toEqual([address, true])
    for (const name of ['README.md', 'ThingUpdater.java', 'main.rs', 'build.sh', 'thing.search', 'BackgroundSyncStream.java#L9000', 'eclipse.dev', '@acme/web.app']) expect([name, isPastedAddress(name)]).toEqual([name, false])
    const link = specEditorExtensions('steering').find((extension) => extension.name === 'link')!
    expect(link.options.shouldAutoLink).toBe(isPastedAddress)
  })
})

describe('isSafeHref: one rule for links (SPC-03, SPC-05, SPC-09)', () => {
  const safe = [
    'https://example.com',
    'http://example.com/a?b=c#d',
    'HTTPS://EXAMPLE.COM',
    'mailto:someone@example.com',
    ' https://example.com',
    'https://example.com/javascript:alert(1)',
    './relative.md',
    '../up/one.md',
    'docs/my file.md',
    'a/b:c',
    '#section',
    '?query=1',
    '/absolute/path',
    '',
    'design.md',
    'file.md?x=javascript:alert(1)',
    // No colon before the path: a browser reads it as a relative path, never as a scheme.
    'javascript%3Aalert(1)',
  ]
  const unsafe = [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'JAVASCRIPT:alert(1)',
    ' javascript:alert(1)',
    '\tjavascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java\rscript:alert(1)',
    '\u0000javascript:alert(1)',
    'javascript\u0000:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    'DATA:text/html,x',
    'file:///etc/passwd',
    'blob:https://example.com/1',
    'about:blank',
    'C:\\docs\\x.md',
    '//evil.example.com',
    '\\\\evil.example.com',
    '/\\evil.example.com',
    '\\/evil.example.com',
    'javascript&colon;alert(1)',
    'javascript&#58;alert(1)',
    'javascript&#x3A;alert(1)',
    'javascript&#0000058alert(1)',
    'jav&#x61;script:alert(1)',
    'jav&#97;script:alert(1)',
    'java&tab;script:alert(1)',
    'javascript\\:alert(1)',
    'java\\script:alert(1)',
    '%6Aavascript:alert(1)',
  ]
  for (const href of safe) it(`allows ${JSON.stringify(href)}`, () => expect(isSafeHref(href)).toBe(true))
  for (const href of unsafe) it(`refuses ${JSON.stringify(href)}`, () => expect(isSafeHref(href)).toBe(false))

  it('refuses a value that is not a string', () => {
    expect(isSafeHref(undefined as unknown as string)).toBe(false)
    expect(isSafeHref({ toString: () => 'https://x' } as unknown as string)).toBe(false)
  })
})

describe('isSafeImageSrc: images load only from https: and this project’s attachments (SPC-17)', () => {
  // A character reference is decoded as a Markdown renderer decodes it: `https&#58;` is `https:`.
  const safe = ['https://example.com/flow.png', 'HTTPS://example.com/a.png', '/api/v1/orgs/org_1/attachments/att_1', 'https&#58;//example.com/a.png']
  const unsafe = [
    'http://example.com/a.png',
    './images/diagram.png',
    'diagram.png',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
    '//example.com/a.png',
    'https:\\\\evil.example.com/a.png',
    'https:/\\evil.example.com/a.png',
    '/api/v1/orgs/org_1/attachments/att_1/../../../secrets',
    '/api/v1/orgs/org_1/attachments/att_1?download=1',
    '/api/v1/orgs/org_1/attachments/',
    '/api/v1/orgs//attachments/att_1',
    'http&#58;//example.com/a.png',
    '',
  ]
  for (const src of safe) it(`loads ${JSON.stringify(src)}`, () => expect(isSafeImageSrc(src)).toBe(true))
  for (const src of unsafe) it(`shows ${JSON.stringify(src)} as text`, () => expect(isSafeImageSrc(src)).toBe(false))
})
