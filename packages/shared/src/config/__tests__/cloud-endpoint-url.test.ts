/**
 * RUN-11 step 4: the cloud's address check, shared by the runner's refusals and WEB-06's setup form.
 */
import { describe, expect, it } from 'bun:test'
import { checkCloudEndpointUrl, cloudAddressClass, cloudEndpointHost, cloudEndpointPort, parseAllowHosts } from '../cloud-endpoint-url.ts'

const reason = (url: string, opts?: Parameters<typeof checkCloudEndpointUrl>[1]) => {
  const result = checkCloudEndpointUrl(url, opts)
  return result.ok ? 'ok' : result.reasonKey
}

describe('checkCloudEndpointUrl', () => {
  it('accepts public https addresses, every preset shape included', () => {
    for (const url of [
      'https://api.openai.com/v1',
      'https://api.deepseek.com',
      'https://my-resource.openai.azure.com/openai/v1',
      'https://gateway.ai.cloudflare.com/v1/abc/def/compat',
      'https://bedrock-runtime.eu-west-1.amazonaws.com',
      'https://litellm.example.com:443/v1',
      'https://litellm.example.com:80/v1',
      'https://api.example.com./v1',
    ]) expect(reason(url)).toBe('ok')
  })

  it('refuses a port the gateway keeps closed and an IP address, which no admin can allow (#1113)', () => {
    for (const url of ['https://litellm.example.com:8443/v1', 'https://litellm.example.com:4000']) expect(reason(url)).toBe('cloud.ai.url.closedPort')
    for (const url of ['https://8.8.8.8/v1', 'https://8.8.8.8:8443/v1', 'https://[2606:4700:4700::1111]/v1']) expect(reason(url)).toBe('cloud.ai.url.ipAddress')
  })

  it('refuses local addresses: localhost names, loopback and unspecified, every spelling', () => {
    for (const url of [
      'http://localhost:11434/v1',
      'https://localhost/v1',
      'https://LOCALHOST./v1',
      'https://ollama.localhost/v1',
      'http://127.0.0.1:4120/v1',
      'https://127.1/v1',
      'https://2130706433/v1',
      'https://0x7f.0.0.1/v1',
      'https://0177.0.0.1/v1',
      'https://0.0.0.0/v1',
      'https://[::1]/v1',
      'https://[::]/v1',
      'https://[::ffff:127.0.0.1]/v1',
      'https://[::ffff:7f00:1]/v1',
    ]) expect(reason(url)).toBe('cloud.ai.url.localAddress')
  })

  it('refuses private, link-local and other non-public addresses, and intranet names', () => {
    for (const url of [
      'http://10.0.0.5:8000/v1',
      'https://172.16.3.4/v1',
      'https://192.168.1.10/v1',
      'http://169.254.169.254/',
      'https://169.254.170.2/v1',
      'https://100.64.0.1/v1',
      'https://168.63.129.16/v1',
      'https://224.0.0.1/v1',
      'https://255.255.255.255/v1',
      'https://198.51.100.7/v1',
      'https://[fd00:ec2::254]/v1',
      'https://[fe80::1]/v1',
      'https://[::ffff:10.0.0.1]/v1',
      'https://[::ffff:169.254.169.254]/v1',
      'https://[64:ff9b::a9fe:a9fe]/v1',
      'https://[2002:a9fe:a9fe::1]/v1',
      'https://[ff02::1]/v1',
      'https://metadata.google.internal/computeMetadata/v1',
      'https://printer.local/v1',
      'https://router.home.arpa/v1',
      'https://intranet/v1',
    ]) expect(reason(url)).toBe('cloud.ai.url.privateAddress')
  })

  it('asks for https only after the address passes', () => {
    expect(reason('http://api.example.com/v1')).toBe('cloud.ai.url.notHttps')
    expect(reason('ftp://api.example.com/v1')).toBe('cloud.ai.url.notHttps')
    expect(reason('ws://api.example.com/v1')).toBe('cloud.ai.url.notHttps')
  })

  it('refuses what is not a usable address: credentials, query, fragment, length, junk', () => {
    for (const url of [
      'https://user:pass@api.example.com/v1',
      'https://user@api.example.com/v1',
      'https://@api.example.com/v1',
      'https://api.example.com/v1?key=1',
      'https://api.example.com/v1?',
      'https://api.example.com/v1#x',
      `https://api.example.com/${'a'.repeat(2049 - 'https://api.example.com/'.length)}`,
      'not a url',
      '',
      ' https://api.example.com/v1',
      'https://api.example.com/v1\n',
      'https://api.exa mple.com/v1',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ]) expect(reason(url)).toBe('cloud.ai.url.invalid')
    expect(reason(`https://api.example.com/${'a'.repeat(2048 - 'https://api.example.com/'.length)}`)).toBe('ok')
    expect(reason(42 as unknown as string)).toBe('cloud.ai.url.invalid')
  })

  it('lets the local stack through allowHosts, by exact host and port only (RUN-11 criterion)', () => {
    expect(reason('http://127.0.0.1:4120/v1', { allowHosts: ['127.0.0.1:4120'] })).toBe('ok')
    expect(reason('http://127.0.0.1:4121/v1', { allowHosts: ['127.0.0.1:4120'] })).toBe('cloud.ai.url.localAddress')
    expect(reason('http://127.0.0.1:4120/v1')).toBe('cloud.ai.url.localAddress')
    expect(reason('http://host.docker.internal:4120/v1', { allowHosts: ['host.docker.internal:4120'] })).toBe('ok')
    expect(reason('http://HOST.DOCKER.INTERNAL:4120/v1', { allowHosts: ['host.docker.internal:4120'] })).toBe('ok')
    // Only the address refusals are skipped
    expect(reason('http://u:p@127.0.0.1:4120/v1', { allowHosts: ['127.0.0.1:4120'] })).toBe('cloud.ai.url.invalid')
    expect(() => checkCloudEndpointUrl('https://a.example.com', { allowHosts: ['*.example.com'] })).toThrow(TypeError)
    expect(() => checkCloudEndpointUrl('https://a.example.com', { allowHosts: ['127.0.0.1'] })).toThrow(TypeError)
    for (const bad of ['Example.com:443', 'a.example.com:0', 'a.example.com:70000', 'a.example.com:1-9', 'http://a.example.com:80', '']) {
      expect(() => parseAllowHosts([bad])).toThrow(TypeError)
    }
    expect([...parseAllowHosts(['127.0.0.1:4120', 'host.docker.internal:4120'])]).toEqual(['127.0.0.1:4120', 'host.docker.internal:4120'])
  })
})

describe('the helpers the runner uses after DNS', () => {
  it('classifies resolved addresses with the same ranges', () => {
    expect(cloudAddressClass('127.0.0.1')).toBe('local')
    expect(cloudAddressClass('::1')).toBe('local')
    expect(cloudAddressClass('169.254.169.254')).toBe('private')
    expect(cloudAddressClass('10.1.2.3')).toBe('private')
    expect(cloudAddressClass('::ffff:192.168.0.1')).toBe('private')
    expect(cloudAddressClass('fd12::1')).toBe('private')
    expect(cloudAddressClass('104.18.32.7')).toBe('public')
    expect(cloudAddressClass('2606:4700::6810:2007')).toBe('public')
    expect(cloudAddressClass('api.example.com')).toBeNull()
    expect(cloudAddressClass('1.2.3')).toBeNull()
  })

  it('reads the host and port of an address', () => {
    expect(cloudEndpointHost('https://API.Example.com./v1')).toBe('api.example.com')
    expect(cloudEndpointHost('https://[2606:4700::1]:8443/v1')).toBe('2606:4700::1')
    expect(cloudEndpointHost('nope')).toBeNull()
    expect(cloudEndpointPort('https://api.example.com/v1')).toBe(443)
    expect(cloudEndpointPort('http://api.example.com/v1')).toBe(80)
    expect(cloudEndpointPort('https://api.example.com:8443/v1')).toBe(8443)
  })
})
