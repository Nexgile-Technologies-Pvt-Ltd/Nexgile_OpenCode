/**
 * What the scripted runs of **Reverse engineering** write of a feature: its rules with their ids, and for each the lines
 * of the fixture's repository that decide it (RUL-1.3). Beside the harness's tests, which score the runs, the platform's
 * own `propose_document` gets the shop's features (specs/rule-evidence/__tests__/rule-evidence.integration.ts).
 */
import { idPrefixFromName } from '@nexgile/spec-model/requirement-ids'
import { repositoryFileText, type SkillFixture } from './fixtures.ts'

/** RUL-1.3: a rule of a feature with the lines of the fixture's repository that decide it. */
export interface ReRule {
  says: string
  code: Array<{ file: string; from: number; to?: number; part?: string }>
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
  /** The design's code links: files and folders from the repository's root. */
  files: string[]
  folders?: string[]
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

/** The ids of a feature's rules (`REQ-CHK-001`): its name's letters, counted through both sections. */
export const ruleIdsFor = (f: ReFeature) => [...f.requirements, ...(f.behaviour ?? [])].map((rule, i) => ({ rule, id: `REQ-${idPrefixFromName(f.title)}-${String(i + 1).padStart(3, '0')}` }))

/** RUL-1.3: the evidence of its rules, with the lines as the fixture's repository has them. */
export const evidenceFor = (fixture: SkillFixture, f: ReFeature) =>
  ruleIdsFor(f).flatMap(({ rule, id }) =>
    rule.code.map((c) => ({
      rule: id,
      path: c.file,
      lineFrom: c.from,
      ...(c.to ? { lineTo: c.to } : {}),
      ...(c.part ? { part: c.part } : {}),
      quote: repositoryFileText(fixture, fixture.repository!, c.file)!.split('\n').slice(c.from - 1, c.to ?? c.from).join('\n'),
    })),
  )

export const featureMarkdown = (f: ReFeature) =>
  [
    '## Overview',
    '',
    `${f.title}, as the code does it today (${f.paths.map((x) => `\`${x}\``).join(', ')}).`,
    '',
    '## Requirements',
    '',
    ...ruleIdsFor(f).slice(0, f.requirements.length).map(({ rule, id }) => `- ${id}: ${rule.says}`),
    '',
    '## Behaviour and rules',
    '',
    ...ruleIdsFor(f).slice(f.requirements.length).map(({ rule, id }) => `- ${id}: ${rule.says}`),
    '',
    '## Out of scope',
    '',
    'Anything the code above does not do.',
  ].join('\n')
