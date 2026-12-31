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
  /** DPH-4: its requirements in full depth, in the place of `requirements`: a story each, and its criteria. */
  deep?: Array<{ title: string; story: string; criteria: ReRule[] }>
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

/** DPH-4: the checkout of the shop as a run in full depth writes it. What no line decides is asked ({@link CHECKOUT_QUESTION}). */
export const CHECKOUT_IN_DEPTH: ReFeature = {
  ...SHOP_FEATURES.find((f) => f.name === 'checkout')!,
  paths: ['src/checkout'],
  requirements: [],
  behaviour: [],
  deep: [
    {
      title: 'Put products into the cart',
      story: 'As a customer, I want to collect several products, so that I can order them together.',
      criteria: [
        { says: 'WHEN a customer adds a product that is not in the cart yet, THE shop SHALL put it there with the number that the customer chose.', code: [{ file: 'src/checkout/cart.ts', from: 20 }] },
        { says: 'WHEN a customer adds a product without a number, THE shop SHALL put one piece of it into the cart.', code: [{ file: 'src/checkout/cart.ts', from: 14 }] },
        { says: 'WHEN a customer adds a product that is in the cart already, THE shop SHALL add the number to the line that is there.', code: [{ file: 'src/checkout/cart.ts', from: 16, to: 17, part: 'the sum' }, { file: 'src/checkout/cart.ts', from: 19, part: 'the line' }] },
        { says: 'IF a line would hold more than 10 pieces of one product, THEN THE shop SHALL refuse it with `too_many` and leave the cart as it was.', code: [{ file: 'src/checkout/cart.ts', from: 9, part: 'the limit' }, { file: 'src/checkout/cart.ts', from: 17, to: 18, part: 'the check' }] },
        { says: 'WHEN a line holds exactly 10 pieces after a product was added, THE shop SHALL accept it.', code: [{ file: 'src/checkout/cart.ts', from: 18 }] },
        { says: 'IF the product does not exist, THEN THE shop SHALL refuse it with `unknown_product`.', code: [{ file: 'src/checkout/cart.ts', from: 15 }] },
        { says: 'WHEN a customer removes a product, THE shop SHALL take its whole line out of the cart, whatever its number.', code: [{ file: 'src/checkout/cart.ts', from: 24, to: 25 }] },
        { says: 'WHEN a customer removes a product that is not in the cart, THE shop SHALL leave the cart as it is, without a message.', code: [{ file: 'src/checkout/cart.ts', from: 25 }] },
        { says: 'WHEN the total is asked for, THE shop SHALL give it in cents, at the prices of that moment.', code: [{ file: 'src/checkout/cart.ts', from: 29, to: 31 }] },
        { says: 'WHILE the cart is empty, THE shop SHALL give a total of 0 cents.', code: [{ file: 'src/checkout/cart.ts', from: 30 }] },
      ],
    },
    {
      title: 'Place an order',
      story: 'As a customer who is signed in, I want to order what is in my cart, so that the products are taken out of stock for me.',
      criteria: [
        { says: 'WHEN a customer who is signed in places an order, THE shop SHALL make an order with an id of its own, the account, the total and the time.', code: [{ file: 'src/checkout/checkout.ts', from: 21 }] },
        { says: 'WHEN an order is placed, THE shop SHALL take the number of each line out of stock.', code: [{ file: 'src/checkout/checkout.ts', from: 20, part: 'each line' }, { file: 'src/catalog/products.ts', from: 33, part: 'the stock' }] },
        { says: 'WHEN an order is placed, THE shop SHALL keep the total at the prices of that moment.', code: [{ file: 'src/checkout/checkout.ts', from: 21 }] },
        { says: 'IF nobody is signed in, THEN THE shop SHALL refuse the order with `sign_in_required`.', code: [{ file: 'src/checkout/checkout.ts', from: 17, to: 18 }] },
        { says: 'IF the session of the customer has ended, THEN THE shop SHALL refuse the order with the same `sign_in_required`.', code: [{ file: 'src/checkout/checkout.ts', from: 17, to: 18, part: 'the refusal' }, { file: 'src/accounts/sessions.ts', from: 20, to: 23, part: 'the end' }] },
        { says: 'IF the cart is empty, THEN THE shop SHALL refuse the order with `cart_empty`.', code: [{ file: 'src/checkout/checkout.ts', from: 19 }] },
        { says: 'IF nobody is signed in and the cart is empty, THEN THE shop SHALL say `sign_in_required` only.', code: [{ file: 'src/checkout/checkout.ts', from: 18, to: 19 }] },
        { says: 'IF a line asks for more than is in stock, THEN THE shop SHALL refuse the order with `out_of_stock`.', code: [{ file: 'src/checkout/checkout.ts', from: 20, part: 'each line' }, { file: 'src/catalog/products.ts', from: 32, part: 'the refusal' }] },
      ],
    },
    {
      title: 'Pay for an order',
      story: 'As a customer, I want to pay for my order with a card, so that it is paid at once.',
      criteria: [
        { says: 'WHEN an order is paid, THE shop SHALL send its total in euro and the card to Cardway.', code: [{ file: 'src/checkout/payments.ts', from: 11, to: 14 }] },
        { says: 'WHEN Cardway takes the money, THE shop SHALL keep the id of the charge.', code: [{ file: 'src/checkout/payments.ts', from: 19, to: 20 }] },
        { says: 'IF the same order is paid a second time, THEN THE shop SHALL send the same key, so that Cardway charges it once.', code: [{ file: 'src/checkout/payments.ts', from: 13 }] },
        { says: 'IF Cardway refuses the card, THEN THE shop SHALL say `card_declined`.', code: [{ file: 'src/checkout/payments.ts', from: 17 }] },
        { says: 'IF Cardway answers with any other mistake, THEN THE shop SHALL say `payment_failed`.', code: [{ file: 'src/checkout/payments.ts', from: 18 }] },
        { says: 'IF Cardway does not answer within 10 seconds, THEN THE shop SHALL stop waiting and say `payment_failed`.', code: [{ file: 'src/checkout/payments.ts', from: 15, to: 16, part: 'the time' }, { file: 'src/checkout/payments.ts', from: 18, part: 'the message' }] },
        { says: 'IF Cardway cannot be reached, THEN THE shop SHALL say `payment_failed`.', code: [{ file: 'src/checkout/payments.ts', from: 16, part: 'the mistake' }, { file: 'src/checkout/payments.ts', from: 18, part: 'the message' }] },
        { says: 'WHEN Cardway answers before the 10 seconds are over, THE shop SHALL use that answer.', code: [{ file: 'src/checkout/payments.ts', from: 15 }] },
      ],
    },
  ],
  files: ['src/checkout/cart.ts', 'src/checkout/checkout.ts', 'src/checkout/payments.ts'],
}

/** What the code of the checkout leaves open: its comment says one thing and the lines do another, and no line asks. */
export const CHECKOUT_QUESTION = [
  'What happens to the products that were taken out of stock when a later line of the same order is refused?',
  '',
  'The comment above `placeOrder` says that nothing is taken then, and the code takes line after line (`src/checkout/checkout.ts`, lines 14 and 20).',
  '',
  '- They are put back: another customer can buy them at once.',
  '- They stay taken: the stock is too low until somebody corrects it.',
].join('\n')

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

const numbered = (prefix: string, n: number) => `${prefix}-${String(n).padStart(3, '0')}`
/**
 * The ids of a feature's rules (`REQ-CHK-001`): its name's letters, counted through both sections. In full depth (DPH-4) each requirement
 * has one, and its criteria are named by it and their place in the list (`AC-CHK-001.2`).
 */
export const ruleIdsFor = (f: ReFeature) => {
  const letters = idPrefixFromName(f.title)
  const deep = f.deep ?? []
  return [
    ...deep.flatMap((r, i) => r.criteria.map((rule, k) => ({ rule, id: `AC-${numbered(letters, i + 1)}.${k + 1}` }))),
    ...[...f.requirements, ...(f.behaviour ?? [])].map((rule, i) => ({ rule, id: `REQ-${numbered(letters, deep.length + i + 1)}` })),
  ]
}
/** Its lines of one line each, without the criteria. */
const linesOf = (f: ReFeature) => ruleIdsFor(f).filter(({ id }) => id.startsWith('REQ-'))
const deepLines = (f: ReFeature) =>
  (f.deep ?? []).flatMap((r, i) => [
    `### REQ-${numbered(idPrefixFromName(f.title), i + 1)}: ${r.title}`,
    '',
    `**User Story:** ${r.story}`,
    '',
    '#### Acceptance Criteria',
    '',
    ...r.criteria.map((c, k) => `${k + 1}. ${c.says}`),
    '',
  ])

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
    ...deepLines(f),
    ...linesOf(f).slice(0, f.requirements.length).map(({ rule, id }) => `- ${id}: ${rule.says}`),
    '',
    '## Behaviour and rules',
    '',
    ...linesOf(f).slice(f.requirements.length).map(({ rule, id }) => `- ${id}: ${rule.says}`),
    '',
    ...(f.notLive?.length ? ['## Not live', '', ...f.notLive.map((says) => `- ${says}`), ''] : []),
    '## Out of scope',
    '',
    'Anything the code above does not do.',
  ].join('\n')
