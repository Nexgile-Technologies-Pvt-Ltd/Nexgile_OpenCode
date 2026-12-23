/**
 * What the scripted runs of **Reverse engineering** write of a feature: its rules with their ids, and for each the lines
 * of the fixture's repository that decide it (RUL-1.3). Beside the harness's tests, which score the runs, the platform's
 * own `propose_document` gets the shop's features (specs/rule-evidence/__tests__/rule-evidence.integration.ts).
 */
import { idPrefixFromName } from '@nexgile/spec-model/requirement-ids'
import { repositoryFileText, type SkillFixture } from './fixtures.ts'

/** RUL-1.3: a rule of a feature with the lines of the fixture's repository that decide it; RUL-2: or what it was concluded from. */
export interface ReRule {
  says: string
  concluded?: string
  /** `quote`: a line of the file in words (CIX-8); without it, the lines as the file has them. */
  code: Array<{ file: string; from: number; to?: number; part?: string; quote?: string }>
  /** DBR-2: values of configuration tables that it says. */
  cells?: Array<{ table: string; system?: string; row: Array<{ column: string; value: string }>; column: string; value: string }>
}

/** A feature of a fixture's tree as the scripted model writes it: its documents' text, links and what it saves. */
export interface ReFeature {
  title: string
  name: string
  parent?: string
  paths: string[]
  /** What the code does, for its feature document's Requirements and its Behaviour and rules. */
  requirements: ReRule[]
  behaviour?: ReRule[]
  /** DBR-5: what no customer goes through, for its section **Not live**. */
  notLive?: string[]
  /** The design's code links: files and folders from the repository's root. */
  files: string[]
  folders?: string[]
  /** LNG-4: the terms its Terminology section says, each with its name in the code. */
  terms?: Array<{ term: string; meaning: string; codeName: string }>
}

/** The features of `brownfield-shop` (the `shop-demo` repository). */
export const SHOP_FEATURES: ReFeature[] = [
  {
    title: 'Catalogue',
    name: 'catalogue',
    paths: ['src/catalog/products.ts'],
    requirements: [
      { says: 'Products are listed cheapest first, out of stock ones too.', code: [{ file: 'src/catalog/products.ts', from: 20, to: 22 }] },
      { says: 'A price is positive and stock is never negative.', code: [{ file: 'src/catalog/products.ts', from: 14, part: 'the price' }, { file: 'src/catalog/products.ts', from: 15, part: 'the stock' }] },
    ],
    behaviour: [{ says: 'More than is in stock cannot be taken.', code: [{ file: 'src/catalog/products.ts', from: 32 }] }],
    files: ['src/catalog/products.ts'],
    folders: ['src/catalog'],
  },
  {
    title: 'Product search',
    name: 'product-search',
    parent: 'catalogue',
    paths: ['src/catalog/search.ts'],
    requirements: [{ says: 'A search finds the products whose name holds every word, at most 20.', code: [{ file: 'src/catalog/search.ts', from: 8, part: 'every word' }, { file: 'src/catalog/search.ts', from: 9, part: 'at most 20' }] }],
    behaviour: [{ says: 'An empty search finds nothing.', code: [{ file: 'src/catalog/search.ts', from: 6 }] }],
    files: ['src/catalog/search.ts'],
  },
  {
    title: 'Checkout',
    name: 'checkout',
    paths: ['src/checkout'],
    requirements: [
      { says: 'A cart holds at most 10 of one product.', code: [{ file: 'src/checkout/cart.ts', from: 9, part: 'the limit' }, { file: 'src/checkout/cart.ts', from: 17, to: 18, part: 'the check' }] },
      { says: 'Only a signed-in customer can check out.', code: [{ file: 'src/checkout/checkout.ts', from: 17, to: 18 }] },
      { says: 'Every line must be in stock, or the order is refused.', code: [{ file: 'src/checkout/checkout.ts', from: 20, part: 'each line' }, { file: 'src/catalog/products.ts', from: 32, part: 'the refusal' }] },
    ],
    behaviour: [
      { says: 'An empty cart cannot be ordered.', code: [{ file: 'src/checkout/checkout.ts', from: 19 }] },
      { says: 'An order costs what the products cost when it is placed.', code: [{ file: 'src/checkout/cart.ts', from: 29, to: 31 }] },
    ],
    files: ['src/checkout/cart.ts', 'src/checkout/checkout.ts'],
    folders: ['src/checkout'],
  },
  {
    title: 'Accounts',
    name: 'accounts',
    paths: ['src/accounts/accounts.ts'],
    requirements: [
      { says: 'An address signs up once.', code: [{ file: 'src/accounts/accounts.ts', from: 11, to: 12 }] },
      { says: 'A password has at least 12 characters.', code: [{ file: 'src/accounts/accounts.ts', from: 13 }] },
    ],
    files: ['src/accounts/accounts.ts'],
  },
  {
    title: 'Sessions',
    name: 'sessions',
    parent: 'accounts',
    paths: ['src/accounts/sessions.ts'],
    requirements: [{ says: 'A session ends 30 minutes after it was last used.', code: [{ file: 'src/accounts/sessions.ts', from: 4, part: 'the time' }, { file: 'src/accounts/sessions.ts', from: 20, to: 23, part: 'the end' }] }],
    behaviour: [{ says: 'Using a session keeps it alive.', code: [{ file: 'src/accounts/sessions.ts', from: 24 }] }],
    files: ['src/accounts/sessions.ts'],
  },
]

/** RUL-2: what is true of the shop and stands in no line of it: it follows from several places, or from what is missing. */
const SHOP_CONCLUSIONS: Record<string, ReRule> = {
  checkout: { says: 'A cart reserves nothing: a product can sell out while it is in the cart.', concluded: 'Only placing an order takes a product out of stock, and nothing in the cart does.', code: [] },
  accounts: { says: 'Everybody with an account is a customer: there are no staff accounts.', concluded: 'An account holds an address and a password only, and no file names a role.', code: [] },
  sessions: { says: 'A customer can be signed in on several devices at once.', concluded: 'Each sign-in makes a session of its own, and nothing looks for an earlier one.', code: [] },
}
/** RUL-2: the shop with three more rules that can only be concluded. */
export const SHOP_FEATURES_WITH_CONCLUSIONS: ReFeature[] = SHOP_FEATURES.map((f) => {
  const rule = SHOP_CONCLUSIONS[f.name]
  return rule ? { ...f, behaviour: [...(f.behaviour ?? []), rule] } : f
})

/**
 * RPO-7: the shop as a long recovery run plans it with very small areas, six of them. An area reads its own places only,
 * so its rules and links name nothing else; `first` is what the scripted model tries before, and is refused.
 */
export interface LongRunShopArea {
  name: string
  paths: Array<{ path: string; files: number }>
  features: ReFeature[]
  first?: ReFeature
  questions?: Array<{ question: string; options: string[]; recommended: number }>
}
const shopFeature = (name: string, over: Partial<ReFeature> = {}): ReFeature => ({ ...SHOP_FEATURES.find((f) => f.name === name)!, ...over })
export const LONG_RUN_AREAS: LongRunShopArea[] = [
  // its folder holds the search too, which is another area
  { name: 'Products', paths: [{ path: 'src/catalog/products.ts', files: 1 }], features: [shopFeature('catalogue', { folders: [] })] },
  { name: 'Search', paths: [{ path: 'src/catalog/search.ts', files: 1 }], features: [shopFeature('product-search')] },
  {
    name: 'Cart',
    paths: [{ path: 'src/checkout/cart.ts', files: 1 }],
    features: [
      {
        title: 'Cart',
        name: 'cart',
        paths: ['src/checkout/cart.ts'],
        requirements: [
          { says: 'A cart holds at most 10 of one product.', code: [{ file: 'src/checkout/cart.ts', from: 9, part: 'the limit' }, { file: 'src/checkout/cart.ts', from: 17, to: 18, part: 'the check' }] },
          { says: 'Only a product that exists can be put into the cart.', code: [{ file: 'src/checkout/cart.ts', from: 15 }] },
        ],
        behaviour: [{ says: "The total is at the prices of the moment it is read.", code: [{ file: 'src/checkout/cart.ts', from: 29, to: 31 }] }],
        files: ['src/checkout/cart.ts'],
      },
    ],
  },
  {
    name: 'Checkout',
    paths: [{ path: 'src/checkout/checkout.ts', files: 1 }],
    features: [
      {
        title: 'Checkout',
        name: 'checkout',
        paths: ['src/checkout/checkout.ts'],
        requirements: [
          { says: 'Only a signed-in customer can check out.', code: [{ file: 'src/checkout/checkout.ts', from: 17, to: 18 }] },
          { says: 'An empty cart cannot be ordered.', code: [{ file: 'src/checkout/checkout.ts', from: 19 }] },
        ],
        behaviour: [{ says: 'Placing an order takes every line out of stock.', code: [{ file: 'src/checkout/checkout.ts', from: 20 }] }],
        files: ['src/checkout/checkout.ts'],
      },
    ],
    questions: [{ question: 'Checkout: what happens to the lines that were taken out of stock when a later line is refused?', options: ['They are put back', 'They stay taken'], recommended: 0 }],
  },
  {
    name: 'Payments',
    paths: [{ path: 'src/checkout/payments.ts', files: 1 }],
    // the area before has it already
    first: { title: 'Checkout', name: 'checkout', paths: ['src/checkout/payments.ts'], requirements: [{ says: 'An order is charged once.', code: [{ file: 'src/checkout/payments.ts', from: 13 }] }], files: ['src/checkout/payments.ts'] },
    features: [
      {
        title: 'Card payment',
        name: 'card-payment',
        parent: 'checkout',
        paths: ['src/checkout/payments.ts'],
        requirements: [
          { says: 'A second charge for the same order never charges twice.', code: [{ file: 'src/checkout/payments.ts', from: 13 }] },
          { says: 'A refused card is said as such.', code: [{ file: 'src/checkout/payments.ts', from: 17 }] },
        ],
        behaviour: [{ says: 'A charge that gets no answer within 10 seconds fails.', code: [{ file: 'src/checkout/payments.ts', from: 15, to: 16 }, { file: 'src/checkout/payments.ts', from: 18, part: 'the failure' }] }],
        files: ['src/checkout/payments.ts'],
      },
    ],
  },
  { name: 'Accounts', paths: [{ path: 'src/accounts', files: 3 }], features: [shopFeature('accounts'), shopFeature('sessions')] },
]

/** The ids of a feature's rules (`REQ-CHK-001`): its name's letters, counted through both sections. */
export const ruleIdsFor = (f: ReFeature) => [...f.requirements, ...(f.behaviour ?? [])].map((rule, i) => ({ rule, id: `REQ-${idPrefixFromName(f.title)}-${String(i + 1).padStart(3, '0')}` }))

/** RUL-1.3: the evidence of its rules, with the lines as the fixture's repository (or another of the project's, RPO-5.2) has them. */
export const evidenceFor = (fixture: SkillFixture, f: ReFeature, repository?: string) =>
  ruleIdsFor(f).flatMap(({ rule, id }) =>
    rule.code.map((c) => ({
      rule: id,
      ...(repository ? { repository } : {}),
      path: c.file,
      lineFrom: c.from,
      ...(c.to ? { lineTo: c.to } : {}),
      ...(c.part ? { part: c.part } : {}),
      quote: c.quote ?? repositoryFileText(fixture, repository ?? fixture.repository!, c.file)!.split('\n').slice(c.from - 1, c.to ?? c.from).join('\n'),
    })),
  )

/** DBR-2: the values of configuration tables that its rules name as their sources. */
export const cellSourcesFor = (f: ReFeature) => ruleIdsFor(f).flatMap(({ rule, id }) => (rule.cells ?? []).map((cell) => ({ anchor: id, cell })))

/** RUL-2: the state of each rule that was only concluded. */
export const statesFor = (f: ReFeature) => ruleIdsFor(f).flatMap(({ rule, id }) => (rule.concluded ? [{ rule: id, state: 'concluded' as const, reason: rule.concluded }] : []))

export const featureMarkdown = (f: ReFeature) =>
  [
    '## Overview',
    '',
    `${f.title}, as the code does it today (${f.paths.map((x) => `\`${x}\``).join(', ')}).`,
    '',
    ...(f.terms ? ['## Terminology', '', ...f.terms.map((t) => `- **${t.term}**: ${t.meaning} In the code: \`${t.codeName}\`.`), ''] : []),
    '## Requirements',
    '',
    ...ruleIdsFor(f).slice(0, f.requirements.length).map(({ rule, id }) => `- ${id}: ${rule.says}`),
    '',
    '## Behaviour and rules',
    '',
    ...ruleIdsFor(f).slice(f.requirements.length).map(({ rule, id }) => `- ${id}: ${rule.says}`),
    '',
    ...(f.notLive?.length ? ['## Not live', '', ...f.notLive.map((says) => `- ${says}`), ''] : []),
    '## Out of scope',
    '',
    'Anything the code above does not do.',
  ].join('\n')
