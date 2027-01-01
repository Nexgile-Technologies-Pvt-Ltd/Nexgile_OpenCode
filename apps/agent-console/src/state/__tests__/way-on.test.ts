/**
 * Whoever presses a button and goes on to another page before the answer comes stays on that page. So what leads on after an answer goes through `useWayOn`, and not through
 * `address.go`. This reads the whole Console for an `address.go` that runs later than its press.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { lateMoves } from '@nexgile/ui/late-moves'
import { Glob } from 'bun'
import { Address } from '../address.ts'

const SRC = join(import.meta.dir, '../..')
/** No page asks for itself whether the person is still there. */
const GUARDS = /(?!)/
const late = (code: string): string[] => lateMoves(new Bun.Transpiler({ loader: 'tsx', target: 'browser' }).transformSync(code), 'address.go', GUARDS)

describe('what leads on after an answer', () => {
  test('is found wherever it stands', () => {
    expect(late("async function a() { address.go('1'); await b(); address.go('2') }")).toHaveLength(1)
    expect(late("const a = <B onDone={() => address.go('1')} onPick={() => address.go('2')} />; const b = <C onKept={(x) => { d(); if (x) { address.go('3') } }} />")).toHaveLength(2)
    expect(late("const go = (to) => address.go(to); const a = <B onSaved={(x) => { go(x) }} />; go('1'); this.address.go('2'); address.query()")).toHaveLength(1)
    expect(late("const leadOn = useWayOn(); const a = <B onDone={() => leadOn('1')} />; async function c() { await b(); leadOn('2') }")).toHaveLength(0)
  })

  test('does not take the person away from another page', async () => {
    const found: string[] = []
    for await (const file of new Glob('**/*.{ts,tsx}').scan(SRC)) {
      if (file.includes('__tests__')) continue
      const code = await Bun.file(join(SRC, file)).text()
      if (code.includes('address.go(')) for (const own of late(code)) found.push(`${file.replaceAll('\\', '/')}: ${own.slice(0, 100)}`)
    }
    expect(found).toEqual([])
  })
})

describe('the way on from a press', () => {
  const at = (path: string) => {
    const window = {
      location: new URL(`https://tools.example.com/agents/${path}`) as unknown as Location,
      history: {
        pushState: (_: unknown, __: string, url: string) => void (window.location = new URL(url, 'https://tools.example.com') as unknown as Location),
        replaceState: (_: unknown, __: string, url: string) => void (window.location = new URL(url, 'https://tools.example.com') as unknown as Location),
      } as unknown as History,
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    return new Address({ base: '/agents/', window: window as never })
  }

  test('goes as long as the person is still there, also when the page itself has written something into its address', () => {
    const address = at('areas/finance/inbox/1')
    const leadOn = address.wayOn()
    address.go('areas/finance/inbox/1?within=7', { replace: true })
    expect([leadOn('areas/finance/inbox/2'), address.here()]).toEqual([true, '/areas/finance/inbox/2'])
    // it was the way on from the first press, and the person is on the next page now
    expect([leadOn('areas/finance/inbox/3'), address.here()]).toEqual([false, '/areas/finance/inbox/2'])
  })

  test('leaves whoever has opened something else where they are, on another page and on the same one', () => {
    for (const other of ['areas/finance/runs', 'areas/finance/starts/clock?open=b']) {
      const address = at('areas/finance/starts/clock?new=yes')
      const leadOn = address.wayOn()
      address.go(other)
      expect([leadOn('areas/finance/starts/clock?open=a'), address.here()]).toEqual([false, `/${other}`])
    }
  })

  test('from what is gone it leads to its list, also when the person went away and came back to it', () => {
    const address = at('areas/finance/knowledge/rules/sources?shows=all')
    const leadOn = address.wayOn()
    address.go('areas/finance/runs')
    address.go('areas/finance/knowledge/rules/sources')
    expect([leadOn('areas/finance/know'), address.here()]).toEqual([false, '/areas/finance/knowledge/rules/sources'])
    expect([leadOn('areas/finance/knowledge?said=gone'), address.here()]).toEqual([true, '/areas/finance/knowledge?said=gone'])
  })
})
