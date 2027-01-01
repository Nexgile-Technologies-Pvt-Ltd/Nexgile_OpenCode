/**
 * ACR-8 (#2463): a made-up Salesforce, SAP, ServiceNow and Dynamics of one small company, to connect under Settings, Databases. For work by hand and for the browser tests; never for a server.
 *
 *   bun scripts/dev-data-apps.ts [salesforce sap servicenow dynamics]   starts them, and stays until its input ends or Ctrl+C
 *
 * The first line that it prints is JSON: `url`, and for each system what the form of a new connection takes, what its objects are called, and the people who can sign in there. Then it takes orders:
 *
 *   POST <url>/<system>/do/<command>   what an administrator does over there, such as `private` with {"kind":"Opportunity"} at Salesforce: `infra/dev/fake-apps/` names them
 *   POST <url>/<system>/line           {"isOpen":false} closes the system for its upkeep, {"waitMs":5000} makes each answer wait
 *   GET  <url>/<system>/asked          what it was asked, with the newest at the end
 */
import { startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { startFakeBusiness } from '../../../infra/dev/fake-business.ts'
import { behindDoors, CONNECTIONS } from '../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import { DATA_APPS, type DataApp } from '@nexgile/platform-client'

/** Somebody who sees everything, and somebody with fewer rights, by the name that the page of the system takes. */
const PEOPLE: Readonly<Record<DataApp, { all: string; fewer: string }>> = {
  salesforce: { all: 'adam', fewer: 'mia' }, sap: { all: 'VICTOR', fewer: 'MIA' }, servicenow: { all: 'adam.admin', fewer: 'mia.member' }, dynamics: { all: 'adam', fewer: 'mia' },
}
const wanted = DATA_APPS.filter((system) => Bun.argv.length < 3 || Bun.argv.slice(2).includes(system))
const [apps, business] = await Promise.all([startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })])
const systems = Object.fromEntries(await Promise.all(wanted.map(async (system) => {
  const made = await CONNECTIONS[system]({ apps, business })
  return [system, { made, ...behindDoors(made) }] as const
})))

const orders = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(request) {
    const [, system = '', what, command = ''] = new URL(request.url).pathname.split('/')
    const one = systems[system]
    if (!one) return new Response('There is no such system.', { status: 404 })
    const body = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {}
    if (what === 'asked') return Response.json(one.doors.flatMap(({ seen }) => seen))
    if (what === 'line') {
      for (const door of one.doors) Object.assign(door, { ...(typeof body.isOpen === 'boolean' && { isOpen: body.isOpen }), ...(typeof body.waitMs === 'number' && { waitMs: body.waitMs }) })
      return Response.json({})
    }
    if (what !== 'do' || !one.made.command) return new Response('There is no such order.', { status: 404 })
    return one.made.command(command, body).then((answer) => Response.json(answer ?? {}), (error: unknown) => new Response(String(error), { status: 400 }))
  },
})

console.log(JSON.stringify({
  url: orders.url.origin,
  systems: Object.fromEntries(Object.entries(systems).map(([system, { made, settings }]) => {
    const { system: _, sign_in: _way, ...others } = settings as unknown as Record<string, unknown>
    return [system, { system, way: system === 'sap' ? 'password' : 'oauth', settings: others, secret: { [system === 'sap' ? 'password' : 'client_secret']: made.password }, names: made.names, people: PEOPLE[system as DataApp] }]
  })),
}))
const stop = async (): Promise<never> => {
  await Promise.all([orders.stop(true), ...Object.values(systems).map((one) => one.stop()), apps.stop(), business.stop()])
  process.exit(0)
}
process.on('SIGINT', () => void stop())
process.on('SIGTERM', () => void stop())
// whoever started it has gone
process.stdin.on('end', () => void stop())
process.stdin.resume()
