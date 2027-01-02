/** CTL-10: what does not follow HTTPS_PROXY by itself is told of it, seen by a made-up proxy, and every call of that kind asks for the way. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { KMSClient, ListKeysCommand } from '@aws-sdk/client-kms'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { sdkWay, throughProxy } from '../way-out.ts'

const HTTPS_PROXY = 'http://proxy.acme.test:3128'

describe('the way out through the proxy of a company', () => {
  test('a socket gets the proxy, unless it leads to somebody who is asked straight, or there is none', () => {
    const at = (address: string, NO_PROXY = '') => throughProxy(address, { HTTPS_PROXY, NO_PROXY }).proxy
    expect(at('wss://chat.test/line')).toBe(HTTPS_PROXY)
    expect(throughProxy('wss://chat.test/line', { https_proxy: HTTPS_PROXY })).toEqual({ proxy: HTTPS_PROXY })
    for (const list of ['chat.test', '.chat.test', '*', 'other.test, CHAT.test:443', '*.chat.test']) expect([list, at('wss://chat.test/line', list), at('wss://eu.chat.test/line', list)]).toEqual([list, undefined, undefined])
    for (const list of ['at.test', 'chat.test:8443', 'eu.chat.test', ',']) expect([list, at('wss://chat.test/line', list)]).toEqual([list, HTTPS_PROXY])
    expect([at('ws://10.0.0.5:9100/line'), throughProxy('wss://chat.test/line', {}).proxy, throughProxy('wss://chat.test/line', { HTTPS_PROXY: ' ' }).proxy]).toEqual([undefined, undefined, undefined])
  })

  test('without a proxy the SDK of AWS stays as it was', () => {
    expect(sdkWay({}, {})).toEqual({})
    expect(sdkWay({ requestTimeout: 5, connectionTimeout: 3 }, {})).toEqual({ requestHandler: { requestTimeout: 5, connectionTimeout: 3 } })
  })

  describe('a made-up proxy', () => {
    const asked: string[] = []
    const proxy = createServer((socket) => socket.once('data', (text) => {
      asked.push(text.toString().split('\r\n')[0]!)
      socket.end('HTTP/1.1 502 Nobody is there\r\n\r\n')
    }))
    const before = { HTTPS_PROXY: process.env.HTTPS_PROXY, https_proxy: process.env.https_proxy, NO_PROXY: process.env.NO_PROXY, no_proxy: process.env.no_proxy }
    let address = ''
    beforeAll(async () => {
      await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
      address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
      for (const name of Object.keys(before)) delete process.env[name]
    })
    afterAll(() => {
      proxy.close()
      for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
    })

    test('sees the key service and a socket, and neither asks the name service first', async () => {
      process.env.HTTPS_PROXY = address
      const client = new KMSClient({ region: 'eu-central-1', endpoint: 'https://keys.nowhere.test', credentials: { accessKeyId: 'made-up', secretAccessKey: 'made-up' }, maxAttempts: 1, ...sdkWay({ requestTimeout: 5_000 }) })
      await expect(client.send(new ListKeysCommand({}))).rejects.toThrow()
      await new Promise((ended) => { new WebSocket('wss://chat.nowhere.test/line', throughProxy('wss://chat.nowhere.test/line') as never).onclose = ended })
      expect(asked).toEqual(['CONNECT keys.nowhere.test:443 HTTP/1.1', 'CONNECT chat.nowhere.test:443 HTTP/1.1'])
    })
  })

  test('every socket and every client of the SDK asks for its way, or is one between our own programs', async () => {
    const src = join(import.meta.dir, '../../..')
    /** To a workspace, its machine or another copy of the platform, all at addresses inside the installation. */
    const inside = new Set(['modules/gateway/upstream.ts', 'modules/own-machines/peers.ts', 'modules/previews/socket.ts', 'modules/tunnels/line.ts'])
    const found: string[] = []
    for (const path of new Bun.Glob('**/*.ts').scanSync(src)) {
      const file = path.replaceAll('\\', '/')
      if (/__tests__|\.test\.|\.integration\./.test(file)) continue
      const text = (await Bun.file(join(src, file)).text()).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      const [sockets, asking] = [text.split(/\bnew \(?WebSocket\b/).length - 1, text.split('throughProxy(').length - 1]
      if (sockets > asking && !inside.has(file)) found.push(`${file}: a socket past the proxy`)
      // the clients that are made here, not their types
      const clients = [...text.matchAll(/^import (?!type)[\s\S]*?\bfrom '@aws-sdk\/client-/gm)].length > 0 ? text.split(/\bnew (?:KMSClient|AwsS3|S3Client|STSClient|SecretsManagerClient)\(/).length - 1 : 0
      if (clients > text.split('sdkWay(').length - 1) found.push(`${file}: a client of the SDK past the proxy`)
    }
    expect(found).toEqual([])
  })
})
