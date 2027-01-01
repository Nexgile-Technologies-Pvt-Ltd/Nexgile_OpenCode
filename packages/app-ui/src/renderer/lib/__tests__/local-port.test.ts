import { expect, test } from 'bun:test'
import { localPort } from '../local-port'

test('the port of an app in the workspace, and none for a page of the internet', () => {
  for (const [address, port] of [
    ['http://localhost:5173', 5173], ['http://localhost:5173/basket?id=2#top', 5173], ['https://127.0.0.1:8443/', 8443], ['http://[::1]:3000/', 3000], ['http://0.0.0.0:8000/', 8000], ['http://shop.localhost:4000/', 4000],
    ['http://localhost/', 80], ['https://localhost/', 443],
    ['https://example.test:5173/', null], ['http://localhost.example.test:5173/', null], ['http://user@example.test:5173/?http://localhost:5173', null], ['about:blank', null], ['file:///workspace/index.html', null], ['ws://localhost:5173', null], ['localhost', null], ['', null], [null, null], [undefined, null],
  ] as const) expect([address, localPort(address)]).toEqual([address, port])
})
