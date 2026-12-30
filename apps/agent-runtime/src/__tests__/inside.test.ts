import { expect, test } from 'bun:test'
import { askThisMachineDirectly } from '../inside.ts'

test('what this machine asks itself does not go to its proxy; every name of before still counts', () => {
  for (const [before, after] of [[{}, '127.0.0.1,localhost'], [{ NO_PROXY: '' }, '127.0.0.1,localhost'], [{ no_proxy: 'inside.test' }, 'inside.test,127.0.0.1,localhost'], [{ NO_PROXY: ' a.test , localhost ' }, 'a.test,localhost,127.0.0.1']] as const) {
    const env: Record<string, string | undefined> = { ...before }
    askThisMachineDirectly(env)
    expect([env.NO_PROXY, env.no_proxy]).toEqual([after, after])
  }
})

test('a program whose only way out is a proxy reaches itself, and nothing else without the proxy', async () => {
  const code = `
    import { askThisMachineDirectly } from ${JSON.stringify(new URL('../inside.ts', import.meta.url).pathname)}
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('here') })
    const ask = (address) => fetch(address).then((res) => res.text(), () => 'refused')
    const before = await ask(server.url)
    askThisMachineDirectly()
    console.log(JSON.stringify([before, await ask(server.url), await ask('http://elsewhere.test/')]))
    await server.stop(true)`
  const proxy = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('the proxy') })
  try {
    const child = Bun.spawn([process.execPath, '-e', code], { stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH, HTTP_PROXY: proxy.url.origin, http_proxy: proxy.url.origin, NO_PROXY: '', no_proxy: '' } })
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual(['the proxy', 'here', 'the proxy'])
  } finally {
    await proxy.stop(true)
  }
})
