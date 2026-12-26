import { describe, expect, test } from 'bun:test'
import { exportErrorText } from '../otel-error-text'

const t = (key: string) => key.split('.').at(-1)!
const refused = 'logs: Proxy refused to open a tunnel: 403 Forbidden'

describe('why an export of agent activity did not arrive', () => {
  test('in the cloud a collector on its usual port 4318 is refused for the port, whatever hosts are allowed (#1792)', () => {
    expect(exportErrorText(t, refused, { endpoint: 'https://collector.alpine.test:4318', host: 'cloud' })).toBe('errorClosedPort')
    expect(exportErrorText(t, refused, { endpoint: 'https://collector.alpine.test', host: 'cloud' })).toBe('errorNetworkRules')
    // On a person's own computer the rules may open any port
    expect(exportErrorText(t, refused, { endpoint: 'https://collector.alpine.test:4318', host: 'desktop' })).toBe('errorNetworkRules')
  })

  test('nobody at the address, and anything else', () => {
    const at = { endpoint: 'https://collector.alpine.test', host: 'cloud' } as const
    expect(exportErrorText(t, 'Proxy refused to open a tunnel: 502 Bad Gateway', at)).toBe('errorUnreachable')
    expect(exportErrorText(t, 'HTTP 401', at)).toBe('HTTP 401')
  })
})
