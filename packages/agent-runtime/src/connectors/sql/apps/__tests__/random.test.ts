import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { differences, expectSame, upTo, whole, ZONES } from './compare.ts'
import { MadeUpApp, type Ways } from './made-up-app.ts'
import { company, ticked, withoutZones } from './random-questions.ts'
import { asInSap, NAMES as NAMES_OF_SAP, ownPath, SERVICE, sapWorld, startOf as startOfSap } from './sap-world.ts'
import { fakeApps, idOf, NAMES, salesforceWorld, startOf } from './salesforce-world.ts'

setDefaultTimeout(60_000)

/** Systems that can do more or less by themselves. What the reader leaves to them has to come out the same each time. */
const WAYS: ReadonlyArray<readonly [name: string, ways: Ways]> = [
  ['adds up, and ignores capitals', { ignoresCase: true }],
  ['tells capitals from small letters', { ignoresCase: false }],
  ['finds too much for some conditions', { ignoresCase: true, isVague: true }],
  ['adds up nothing', { ignoresCase: false, canSum: false }],
  ['gives few groups at once', { ignoresCase: true, mostGroups: 3 }],
  ['says no zone, and puts records without a value first', { ignoresCase: false, hasLowestEmpties: true }],
]

describe('a question that a program made up has the same answer as over the whole tables in a database', () => {
  for (const [at, [name, ways]] of WAYS.entries()) {
    test(`a system that ${name}`, async () => {
      const zone = ZONES[at % ZONES.length]!
      const tables = ways.hasLowestEmpties ? withoutZones(company(at + 1)) : company(at + 1)
      const connection = await whole(tables, zone, ways.ignoresCase)
      const app = new MadeUpApp(connection, tables, ways)
      expectSame(await differences({ seeds: upTo(10_000 * at + 1, 40), tables, connection, app, zone, ignoresCase: ways.ignoresCase }), 30)
      // it was asked with conditions, and not only for everything
      expect(app.log.filter((one) => one.includes(' WHERE ')).length).toBeGreaterThan(10)
      if (ways.canSum !== false) expect(app.log.filter((one) => one.includes(' GROUP BY ')).length).toBeGreaterThan(0)
    })
  }

  const apps = fakeApps()
  afterAll(async () => (await apps).stop())
  test('Salesforce', async () => {
    const tables = ticked(company(7, 260, idOf))
    const connection = await whole(tables, 'Europe/Berlin', true, [22, 6])
    const { app } = await salesforceWorld(await apps, startOf(tables))
    expectSame(await differences({ seeds: upTo(1, 80), tables, connection, app, zone: 'Europe/Berlin', names: NAMES, ignoresCase: true }), 60)
  })
  for (const version of [2, 4] as const) {
    test(`SAP over OData ${version}`, async () => {
      const tables = asInSap(company(version, 260), version)
      const connection = await whole(tables, 'Europe/Berlin', false)
      const { app } = sapWorld(await apps, startOfSap(tables, version, { sums: version === 4 }), [ownPath(SERVICE, version)])
      expectSame(await differences({ seeds: upTo(1_000, 80), tables, connection, app, zone: 'Europe/Berlin', names: NAMES_OF_SAP, ignoresCase: false }), 60)
    })
  }
})
