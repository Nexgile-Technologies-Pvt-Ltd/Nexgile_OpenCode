/** LST-5: names that customers write down are asked for without the few threads that all calls of the process share, and one of several addresses may be dead. */
import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { addressesOfName, firstToConnect } from '../name-addresses.ts'

const SRC = resolve(import.meta.dir, '../..')
/** Each asks for names that the deployment itself is set up with, or runs on a developer's machine alone. */
const IN_THREADS = [
  'http/name-addresses.ts',
  'incidents/development.ts',
  'knowledge/connections/development.ts',
  'modules/runners/providers/fly-machines-host.ts',
  'modules/runners/providers/kubernetes-host.ts',
]

test('only these files ask for a name in the threads that all calls share', () => {
  const found: string[] = []
  for (const path of new Bun.Glob('**/*.ts').scanSync(SRC)) {
    const file = path.replaceAll('\\', '/')
    if (/__tests__|\.test\.ts$/.test(file)) continue
    const text = readFileSync(resolve(SRC, file), 'utf8')
    // `Resolver` and `resolve…` of the same module need no thread
    if (/import \{[^}]*\blookup\b[^}]*\} from '(?:node:)?dns(?:\/promises)?'|import\('(?:node:)?dns|import (?:\* as )?\w+ from '(?:node:)?dns|\bdns\.lookup\(/.test(text.replaceAll(/^\s*(?:\*|\/\/).*$/gm, ''))) found.push(file)
  }
  expect(found.sort()).toEqual([...IN_THREADS].sort())
})

test('this machine is known by itself', async () => {
  for (const name of ['localhost', 'LOCALHOST.', 'a.localhost']) expect(await addressesOfName(name)).toEqual(['127.0.0.1', '::1'])
  await expect(addressesOfName('x..y')).rejects.toThrow()
})

describe('the first address that takes a connection', () => {
  /** `dead` never answers, `refuses` says no at once, `slow` connects after 30 ms, every other at once. */
  const net = () => {
    const opened: string[] = []
    const closed: string[] = []
    const open = ({ host }: { host: string; port: number }) => {
      opened.push(host)
      const socket = Object.assign(new EventEmitter(), { destroy: () => void closed.push(host) })
      if (host === 'refuses') queueMicrotask(() => socket.emit('error', new Error('refused')))
      else if (host !== 'dead') setTimeout(() => socket.emit('connect'), host === 'slow' ? 30 : 0)
      return socket as unknown as ReturnType<typeof import('node:net').connect>
    }
    return { opened, closed, open }
  }

  test('is found beside dead ones, at once after one that refuses, and no connection stays open', async () => {
    const { opened, closed, open } = net()
    expect(await firstToConnect(['dead', 'refuses', 'good', 'never asked'], 443, null, open)).toBe('good')
    expect([opened, closed]).toEqual([['dead', 'refuses', 'good'], ['dead', 'refuses', 'good']])
  })

  test('the one that comes first is taken when it only takes its time', async () => {
    const { opened, open } = net()
    expect([await firstToConnect(['slow', 'good'], 443, null, open), opened]).toEqual(['slow', ['slow']])
  })

  test('is none when all refuse, when there is none, and when the time is over', async () => {
    const { closed, open } = net()
    expect(await firstToConnect(['refuses', 'refuses'], 443, null, open)).toBeUndefined()
    expect(await firstToConnect([], 443, null, open)).toBeUndefined()
    expect(await firstToConnect(['good'], 443, AbortSignal.abort(), open)).toBeUndefined()
    closed.length = 0
    expect(await firstToConnect(['dead'], 443, AbortSignal.timeout(20), open)).toBeUndefined()
    expect(closed).toEqual(['dead'])
  })
})
