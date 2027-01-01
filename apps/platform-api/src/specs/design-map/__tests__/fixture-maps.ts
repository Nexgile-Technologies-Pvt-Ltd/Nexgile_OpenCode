/**
 * DGN-1: the parts and arrows of the sample repositories in `infra/dev/fixtures`, as a person wrote them down after reading each one, not
 * copied from what the rules say. `missing` is what a person sees in the code and the rules do not say: a run asks the agent for these.
 */
export interface FixtureMap {
  parts: ReadonlyArray<readonly [name: string, kind: string]>
  arrows: readonly string[]
  missing?: readonly string[]
}

const NOTHING_RUNS: FixtureMap = { parts: [], arrows: [] }

export const FIXTURE_MAPS: Readonly<Record<string, FixtureMap>> = {
  'depth-shop': {
    parts: [
      ['Shop', 'application'], ['Desk', 'application'],
      ['Catalogue', 'service'], ['Basket', 'service'], ['Orders', 'service'], ['Payments', 'service'], ['Accounts', 'service'],
      ['PostgreSQL', 'store'], ['Queue', 'store'], ['Brackenpay', 'outside'],
      // two folders without a build file: `packages/common` is imported by all seven parts, `packages/pages` by the two that people open
      ['Common', 'piece'], ['Pages', 'piece'],
    ],
    arrows: [
      'Shop > Catalogue: products', 'Shop > Basket: baskets', 'Shop > Orders: orders', 'Shop > Payments: cards, payments', 'Shop > Accounts: password, sessions',
      'Desk > Orders: orders, returns', 'Desk > Catalogue: products, stock', 'Desk > Accounts: messages',
      'Basket > Catalogue: products', 'Basket > PostgreSQL: baskets, vouchers',
      'Orders > Basket: baskets', 'Orders > PostgreSQL: orders, returns, counters', 'Orders > Queue: stock to release, order cancelled',
      'Payments > Brackenpay: payments, cards', 'Payments > PostgreSQL: payments, cards', 'Payments > Queue: payment answered, order confirmed',
      'Catalogue > PostgreSQL: products, stock', 'Catalogue > Queue: order to check, stock answered',
      'Accounts > Orders: orders', 'Accounts > PostgreSQL: messages, growers, accounts', 'Accounts > Queue: order placed, order cancelled',
      'Shop > Common: -', 'Desk > Common: -', 'Catalogue > Common: -', 'Basket > Common: -', 'Orders > Common: -', 'Payments > Common: -', 'Accounts > Common: -',
      'Shop > Pages: -', 'Desk > Pages: -',
    ],
  },
  'bank-demo': { parts: [['NIGHTPAY', 'job'], ['Db2', 'store']], arrows: ['NIGHTPAY > Db2: -'] },
  // one page of parcels with its database; the three folders beside it hold only a library and its tests
  'containers-demo': { parts: [['Parcels web', 'service'], ['PostgreSQL', 'store']], arrows: ['Parcels web > PostgreSQL: parcels'] },
  // the portal and the window of the warehouse have no project file
  'dotnet-demo': { parts: [['Shop web', 'application'], ['SQL Server', 'store']], arrows: ['Shop web > SQL Server: -'], missing: ['Shop.Portal', 'Shop.Desktop'] },
  'jsp-demo': { parts: [['Order desk', 'application']], arrows: [] },
  // the prices of a shop: what the shop imports
  'journeys': NOTHING_RUNS,
  // the shop itself is a library: nothing in the repository starts it
  'laden-demo': { parts: [['ZUSCHLAG', 'job'], ['Db2', 'store']], arrows: ['ZUSCHLAG > Db2: -'], missing: ['the company that takes the cards', 'the company that sends the emails'] },
  'payroll-demo': { parts: [['HRJOB', 'job'], ['PAYJOB', 'job'], ['Db2', 'store']], arrows: ['HRJOB > Db2: -', 'PAYJOB > Db2: -'] },
  'policy-demo': {
    parts: [['CUSTSCR1', 'application'], ['Portal', 'service'], ['MONTHAGT', 'job'], ['NIGHTPOL', 'job'], ['YEAREND1', 'job'], ['Db2', 'store'], ['LIFE.POLICY', 'store'], ['File transfer', 'outside']],
    arrows: ['CUSTSCR1 > LIFE.POLICY: -', 'MONTHAGT > File transfer: -', 'MONTHAGT > LIFE.POLICY: -', 'NIGHTPOL > Db2: -', 'NIGHTPOL > LIFE.POLICY: -', 'YEAREND1 > Db2: -'],
  },
  // a made-up shop with holes for the attack tests: one program that keeps everything in its memory
  'weak-shop': { parts: [['Weak shop', 'service']], arrows: [] },
  'prototype-demo': { parts: [['Workshop board prototype', 'application']], arrows: [], missing: ['the company that sends the text messages'] },
  // libraries, texts, and things that a platform of another company runs
  'billing-demo': NOTHING_RUNS,
  'exports-demo': { ...NOTHING_RUNS, missing: ['the app on ServiceNow', 'the app on Power Platform', 'the program in SAP'] },
  'figures-demo': { ...NOTHING_RUNS, missing: ['the load package of the night', 'the data warehouse', 'the report'] },
  'hello-world': NOTHING_RUNS,
  // functions of a made-up shop for the agent of incidents; no service of it has a build file, and nothing starts one
  'incidents-shop': { ...NOTHING_RUNS, missing: ['the catalogue, the checkout and the other services', 'the company that takes the cards'] },
  'platforms-demo': { ...NOTHING_RUNS, missing: ['the app on Salesforce', 'the program in SAP'] },
  'rules-demo': { ...NOTHING_RUNS, missing: ['the order desk with its process engine'] },
  'shop-demo': { ...NOTHING_RUNS, missing: ['the company that takes the cards', 'Postlane, which sends the emails'] },
  'shop-ja-demo': { ...NOTHING_RUNS, missing: ['the company that takes the cards', 'the company that sends the emails'] },
  'specs-demo': NOTHING_RUNS,
}
