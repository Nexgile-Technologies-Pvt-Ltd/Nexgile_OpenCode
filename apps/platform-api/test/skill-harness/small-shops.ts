/**
 * LNG-4: what the scripted runs of **Reverse engineering** write of the small shop in each of its languages: the same
 * features of `shop-demo`, `laden-demo` (German names; its files and lines are the twins of the English ones) and
 * `shop-ja-demo`, the surcharge that only `laden-demo` has, and the list of its names.
 */
import { loadSkillFixture, type SkillFixture } from './fixtures.ts'
import { LONG_RUN_AREAS, SHOP_FEATURES, type ReFeature } from './reverse-engineering.ts'

/** Each file of `shop-demo`, and its twin in `laden-demo`. */
const TWINS: Record<string, string> = {
  'src/catalog/products.ts': 'src/artikel/artikel.ts',
  'src/catalog/search.ts': 'src/artikel/suche.ts',
  'src/checkout/cart.ts': 'src/bestellung/warenkorb.ts',
  'src/checkout/checkout.ts': 'src/bestellung/bestellung.ts',
  'src/checkout/payments.ts': 'src/bestellung/zahlung.ts',
  'src/accounts/accounts.ts': 'src/kunden/konto.ts',
  'src/accounts/mail.ts': 'src/kunden/post.ts',
  'src/accounts/sessions.ts': 'src/kunden/sitzung.ts',
  'src/catalog': 'src/artikel',
  'src/checkout': 'src/bestellung',
  'src/accounts': 'src/kunden',
}
const twin = (path: string): string => {
  const german = TWINS[path]
  if (!german) throw new Error(`${path} has no twin in laden-demo`)
  return german
}

const MAIL_RULE = { says: 'A new customer gets a welcome mail, and signing up never waits for it.', code: [{ file: 'src/accounts/mail.ts', from: 8, to: 12 }] }

/** The shop's features with all of the rules that the rubric expects. */
export const SMALL_SHOP_FEATURES: ReFeature[] = [
  ...SHOP_FEATURES.map((f) => (f.name === 'accounts' ? { ...f, paths: [...f.paths, 'src/accounts/mail.ts'], behaviour: [...(f.behaviour ?? []), MAIL_RULE], files: [...f.files, 'src/accounts/mail.ts'] } : f)),
  ...LONG_RUN_AREAS.find((a) => a.name === 'Payments')!.features,
]

const inGerman = (rules: ReFeature['requirements']) => rules.map((r) => ({ ...r, code: r.code.map((c) => ({ ...c, file: twin(c.file) })) }))

/** What the list of names of `laden-demo` says: a term of the documents, its word in German, and its names in the code. */
export const GERMAN_NAMES: ReadonlyArray<{ term: string; meaning: string; word: string; codeName: string; seen: string }> = [
  { term: 'product', meaning: 'What the shop sells, with its price and its stock.', word: 'Artikel', codeName: 'Artikel', seen: 'src/artikel/artikel.ts:2' },
  { term: 'stock', meaning: 'How many pieces of a product are in the store.', word: 'Bestand', codeName: 'bestand', seen: 'src/artikel/artikel.ts:7' },
  { term: 'cart', meaning: 'The products a customer has chosen and not ordered yet.', word: 'Warenkorb', codeName: 'Warenkorb', seen: 'src/bestellung/warenkorb.ts:11' },
  { term: 'order', meaning: 'What a customer buys at once, with its total.', word: 'Bestellung', codeName: 'Bestellung, BESTELLUNG', seen: 'src/bestellung/bestellung.ts:5' },
  { term: 'payment', meaning: 'Charging the total of an order to a card.', word: 'Zahlung', codeName: 'bucheZahlung', seen: 'src/bestellung/zahlung.ts:10' },
  { term: 'customer', meaning: 'Somebody with an account of the shop.', word: 'Kunde', codeName: 'KUNDE, Konto', seen: 'db/tabellen.sql:1' },
  { term: 'customer number', meaning: 'The number that names a customer, the key of the customers.', word: 'Kundennummer', codeName: 'KUNDNR', seen: 'db/tabellen.sql:2' },
  { term: 'password', meaning: 'What a customer signs in with, beside the address.', word: 'Kennwort', codeName: 'kennwort', seen: 'src/kunden/konto.ts:10' },
  { term: 'session', meaning: 'The time a customer stays signed in.', word: 'Sitzung', codeName: 'sitzung', seen: 'src/kunden/sitzung.ts:6' },
  { term: 'welcome mail', meaning: 'The mail a new customer gets.', word: 'Begrüßungsmail', codeName: 'schickeBegruessung', seen: 'src/kunden/post.ts:7' },
  { term: 'surcharge', meaning: 'What a small order costs more.', word: 'Zuschlag', codeName: 'ZUSCHLAG, BERECHNE-ZUSCHLAG', seen: 'batch/ZUSCHLAG.cbl:15' },
]

/** The surcharge of a small order, from a COBOL program; what `SPKZ` stands for is not known. */
export const SURCHARGE_FEATURE: ReFeature = {
  title: 'Surcharge',
  name: 'surcharge',
  paths: ['batch', 'db'],
  terms: GERMAN_NAMES.filter((n) => ['surcharge', 'customer number'].includes(n.term)).map(({ term, meaning, codeName }) => ({ term: term[0]!.toUpperCase() + term.slice(1), meaning, codeName: codeName.split(',')[0]! })),
  requirements: [
    { says: 'An order below 50 euros has a surcharge of 4.90 euros.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 17, to: 18 }] },
    { says: 'Every other order has none.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 19, to: 20 }] },
  ],
  behaviour: [{ says: 'When `SPKZ` is `J`, the order has no surcharge.', code: [{ file: 'batch/ZUSCHLAG.cbl', from: 22, to: 24 }] }],
  files: ['batch/ZUSCHLAG.cbl', 'db/tabellen.sql'],
}

export const GERMAN_SHOP_FEATURES: ReFeature[] = [
  ...SMALL_SHOP_FEATURES.map((f) => ({ ...f, paths: f.paths.map(twin), requirements: inGerman(f.requirements), ...(f.behaviour ? { behaviour: inGerman(f.behaviour) } : {}), files: f.files.map(twin), ...(f.folders ? { folders: f.folders.map(twin) } : {}) })),
  SURCHARGE_FEATURE,
]

/** The three projects, each with the features a run writes of it. */
export const SMALL_SHOP_RUNS: ReadonlyArray<{ shop: 'shop-demo' | 'laden-demo' | 'shop-ja-demo'; fixture: SkillFixture; features: ReFeature[] }> = [
  { shop: 'shop-demo', fixture: loadSkillFixture('brownfield-shop'), features: SMALL_SHOP_FEATURES },
  { shop: 'laden-demo', fixture: loadSkillFixture('brownfield-laden'), features: GERMAN_SHOP_FEATURES },
  { shop: 'shop-ja-demo', fixture: loadSkillFixture('brownfield-shop-ja'), features: SMALL_SHOP_FEATURES },
]
