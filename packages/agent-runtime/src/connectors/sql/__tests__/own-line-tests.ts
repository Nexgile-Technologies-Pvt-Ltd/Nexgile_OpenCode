/**
 * A database that is asked over a line that somebody else opens: whoever serves many companies looks at the address first, or goes through the relay of
 * the company (`Around.connect`). And what a query would read, before it runs (`Session.estimate`).
 */
import { expect } from 'bun:test'
import { connect, type Socket } from 'node:net'
import type { Around, Session } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { DatabaseSecret } from '../secret.ts'
import type { SqlSettings } from '../settings.ts'
import { systemOf } from '../systems.ts'
import { testConnection } from '../test.ts'
import { AROUND } from './world.ts'

const STOP = AbortSignal.any([])

export const queryOf = (text: string) => ({ kind: 'query' as const, parts: [text], values: new Map<string, never>(), isRead: true as const })

export async function withSession<T>(settings: SqlSettings, secret: DatabaseSecret, more: Partial<Around>, work: (session: Session) => Promise<T>): Promise<T> {
  const session = await systemOf(settings).open(settings, secret, STOP, { ...AROUND, kept: new Map(), ...more })
  try {
    return await work(session)
  } finally {
    session.destroy()
  }
}

/** So many bytes, or what is wrong with it. */
export const estimateOf = (session: Session, text: string, tables: string[][] = []): Promise<number | string | null> =>
  session.estimate!(queryOf(text), tables, STOP).catch((error: unknown) => {
    if (error instanceof SqlFailure) return `${error.kind} ${error.code}`
    throw error
  })

/** `settings` name a machine that is not there: only the line leads to `real`. */
export async function expectOwnLine(settings: SqlSettings, secret: DatabaseSecret, real: { host: string; port: number }): Promise<void> {
  const places: Array<{ host: string; port: number }> = []
  const lines: Socket[] = []
  const line: Around['connect'] = (place) => {
    places.push(place)
    return new Promise((resolve, reject) => {
      const socket = connect(real)
      lines.push(socket)
      socket.once('connect', () => resolve(socket)).once('error', reject)
    })
  }
  const away = { ...settings, host: 'warehouse.inner.test', port: 4711 } as SqlSettings
  const read = (session: Session) => session.read({ question: queryOf('select 1 as n'), person: null, limit: 5, timeoutMs: 5_000 }, STOP)
  expect((await withSession(away, secret, { connect: line }, read)).rows).toEqual([['1']])
  expect(places.length).toBeGreaterThan(0)
  expect(new Set(places.map(({ host, port }) => `${host}:${port}`))).toEqual(new Set(['warehouse.inner.test:4711']))
  const asked = places.length
  const said = async (connect: Around['connect']) => {
    const { steps } = await testConnection(away, secret, { ...AROUND, kept: new Map(), connect }, { mayWrite: false })
    return Object.fromEntries(steps.map(({ question, state, message, code }) => [question, `${state} ${code ?? ''} ${state === 'no' ? message : ''}`.trim()]))
  }
  expect(await said(line)).toMatchObject({ reached: 'yes', sign_in: 'yes', can_read: 'yes' })
  expect(places.length).toBeGreaterThan(asked)
  // nobody forgets a line
  for (const end = Date.now() + 5_000; lines.some(({ destroyed }) => !destroyed) && Date.now() < end; ) await Bun.sleep(20)
  expect(lines.filter(({ destroyed }) => !destroyed)).toEqual([])

  // whoever opens the line says why not, and its words come through
  const closed = () => Promise.reject(new SqlFailure('not_sent', 'inner_address', 'This address lies inside a network.'))
  await expect(withSession(away, secret, { connect: closed }, read)).rejects.toMatchObject({ kind: 'not_sent', code: 'inner_address', message: 'This address lies inside a network.' })
  expect(await said(closed)).toMatchObject({ reached: 'no inner_address This address lies inside a network.' })
  const nobody = () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED 10.0.0.7:4711'), { code: 'ECONNREFUSED' }))
  await expect(withSession(away, secret, { connect: nobody }, read)).rejects.toMatchObject({ kind: 'not_sent', code: 'not_reachable' })
  expect(await said(nobody)).toMatchObject({ reached: 'no not_reachable The server does not answer (ECONNREFUSED).' })

  // the certificate is still looked at by the name of the machine
  await expect(withSession({ ...away, tls: 'verify' } as SqlSettings, secret, { connect: line }, read)).rejects.toMatchObject({ kind: 'not_sent', code: expect.stringMatching(/^not_(trusted|encrypted)$/) })
}
