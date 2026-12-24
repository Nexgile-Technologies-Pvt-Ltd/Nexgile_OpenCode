import { describe, expect, test } from 'bun:test'
import { loadFailure, loadGivenUp } from './load-failure.ts'

describe('loadFailure', () => {
  test('says what happened and to which host, without the words of the program', () => {
    const playwright = (code: string, url: string) => `page.goto: net::${code} at ${url}\nCall log:\n  - navigating to "${url}", waiting until "load"\n`
    expect(loadFailure('https://localhost:8123/a', playwright('ERR_SSL_PROTOCOL_ERROR', 'https://localhost:8123/a'))).toBe('localhost:8123 gave no secure answer. If it has no certificate, open it with http:// (net::ERR_SSL_PROTOCOL_ERROR).')
    expect(loadFailure('https://a.test/', playwright('ERR_CERT_AUTHORITY_INVALID', 'https://a.test/'))).toBe('a.test has no certificate that this browser trusts, so its page was not opened (net::ERR_CERT_AUTHORITY_INVALID).')
    expect(loadFailure('http://a.test:81/', "ERR_CONNECTION_REFUSED (-102) loading 'http://a.test:81/'")).toBe('a.test:81 refused the connection: nothing answers at this address now (net::ERR_CONNECTION_REFUSED).')
    expect(loadFailure('http://a.test/', playwright('ERR_QUIC_PROTOCOL_ERROR', 'http://a.test/'))).toBe('a.test could not be opened (net::ERR_QUIC_PROTOCOL_ERROR).')
  })

  test('is nothing for a load that another one replaced, and for another error', () => {
    expect(loadFailure('http://a.test/', 'net::ERR_ABORTED at http://a.test/')).toBeNull()
    expect(loadFailure('http://a.test/', 'Navigation to "http://a.test/" timed out after 30s')).toBeNull()
  })
})

describe('loadGivenUp', () => {
  test('is a note for a load that was stopped, replaced or answered without a page', () => {
    const aborted = 'goto: net::ERR_ABORTED at http://a.test:81/x\nCall log:\n  - navigating to "http://a.test:81/x"'
    expect(loadGivenUp('http://a.test:81/x', aborted, true)).toBe('Loading a.test:81 was stopped before it was done.')
    expect(loadGivenUp('http://a.test:81/x', aborted)).toBe('The page of a.test:81 is not shown: it was stopped, another address was opened before it had loaded, or its answer was no page.')
    expect(loadGivenUp('http://a.test/', "ERR_ABORTED (-3) loading 'http://a.test/'")).toStartWith('The page of a.test is not shown')
    expect(loadGivenUp('http://a.test/', 'Navigation to "http://a.test/" is interrupted by another navigation to "http://b.test/"')).toStartWith('The page of a.test is not shown')
  })

  test('is nothing for a load that failed', () => {
    expect(loadGivenUp('http://a.test/', 'net::ERR_CONNECTION_REFUSED at http://a.test/')).toBeNull()
    expect(loadGivenUp('http://a.test/', 'net::ERR_CONNECTION_ABORTED at http://a.test/')).toBeNull()
    expect(loadGivenUp('http://a.test/', 'Navigation to "http://a.test/" is interrupted by another navigation to "chrome-error://chromewebdata/"')).toBeNull()
  })
})
