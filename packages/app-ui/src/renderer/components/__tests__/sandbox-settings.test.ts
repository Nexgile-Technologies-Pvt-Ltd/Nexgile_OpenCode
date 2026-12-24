/** Settings > App > Sandbox offers only what the runner takes, and says what it did not take (#1116). */
import { describe, expect, it } from 'bun:test'
import { domainsNotAdded, networkModes } from '../SandboxSettings'

describe('the sandbox settings', () => {
  it('do not offer an open network in a cloud workspace', () => {
    expect(networkModes(true)).toEqual(['blocked', 'limited'])
    expect(networkModes(false)).toEqual(['blocked', 'limited', 'open'])
  })

  it('name the hosts that were typed and are not in the saved list', () => {
    const saved = ['github.com', '*.example.com', 'docs.example.org']
    expect(domainsNotAdded(['GitHub.com', '*.example.com', 'https://docs.example.org/x?y=1', 'docs.example.org:443'], saved)).toEqual([])
    expect(domainsNotAdded(['github.com', 'evil.test', 'not', 'a', 'domain!', 'evil.test'], saved)).toEqual(['evil.test', 'not', 'a', 'domain!'])
    expect(domainsNotAdded([], saved)).toEqual([])
  })
})
