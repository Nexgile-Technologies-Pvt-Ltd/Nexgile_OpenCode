/** The programs of customers beside the Monday (END-4, #2214): what is counted of them, and the address that they call. */
import { afterAll, describe, expect, it } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { hear, LANGUAGES, languagesOf, openBalancer, type Served } from '../agents/customers.ts'
import type { Program } from '../agents/installation.ts'
import { Tally } from '../driver/stats.ts'

describe('what a program of a customer says', () => {
  it('is counted as paid only with a refund and the end of the run', () => {
    const served: Served = { tally: new Tally(), taken: new Set(), paid: new Set() }
    for (const line of ['taken inv-a-1', 'paid inv-a-1 rf-7 run.done', 'taken inv-a-2', 'again inv-a-2 NotReached: no answer', 'taken inv-a-3', 'paid inv-a-3 undefined run.done', 'taken inv-a-4', 'paid inv-a-4 rf-8 step.finished']) hear(served, 'python', line)
    expect([...served.taken]).toEqual(['inv-a-1', 'inv-a-2', 'inv-a-3', 'inv-a-4'])
    expect([...served.paid]).toEqual(['inv-a-1'])
    expect(Object.fromEntries(served.tally.counts)).toEqual({ 'python: paid': 1, 'python: again after NotReached': 1, 'python: another end': 2 })
  })

  it('has a program in every language', () => {
    expect(readdirSync(join(import.meta.dir, '../agents/customers')).sort()).toEqual(Object.values(LANGUAGES).map(({ program }) => program).sort())
  })
})

it('takes the languages from the environment, and refuses one that there is not', async () => {
  expect(await languagesOf('none')).toEqual([])
  expect(await languagesOf('java,typescript')).toEqual(['java', 'typescript'])
  await expect(languagesOf('typescript,cobol')).rejects.toThrow('"cobol"')
  for (const one of await languagesOf(undefined)) expect(Object.keys(LANGUAGES)).toContain(one)
})

describe('the load balancer', () => {
  const servers = ['one', 'two'].map((name) => {
    let isReady = true
    const server = Bun.serve({
      hostname: '127.0.0.1', port: 0,
      fetch: (request) => (request.url.endsWith('/health/ready') ? new Response('', { status: isReady ? 200 : 503 }) : new Response(name, { headers: { connection: 'close' } })),
    })
    return { address: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true), be: (ready: boolean) => void (isReady = ready) }
  })
  afterAll(async () => void (await Promise.all(servers.map(({ stop }) => stop()))))

  it('gives a new connection to the next program that is ready, and none to one that is not', async () => {
    const balancer = await openBalancer({ programs: servers.map(({ address }) => ({ address })) as Program[] })
    const asked = async (times: number): Promise<string[]> => {
      const said: string[] = []
      for (let time = 0; time < times; time++) said.push(await fetch(balancer.address, { headers: { connection: 'close' }, keepalive: false }).then((answer) => answer.text(), () => 'nobody'))
      return said
    }
    try {
      expect(new Set(await asked(4))).toEqual(new Set(['one', 'two']))
      servers[0]!.be(false)
      await Bun.sleep(1_500)
      expect(await asked(4)).toEqual(['two', 'two', 'two', 'two'])
      servers[1]!.be(false)
      await Bun.sleep(1_500)
      expect(await asked(1)).toEqual(['nobody'])
      servers[1]!.be(true)
      await Bun.sleep(1_500)
      expect(await asked(1)).toEqual(['two'])
    } finally {
      await balancer.stop()
    }
  })
})
