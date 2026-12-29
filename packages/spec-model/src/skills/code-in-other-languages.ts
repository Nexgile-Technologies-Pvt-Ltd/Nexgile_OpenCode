/**
 * LNG-4: what the rubric of **Reverse engineering** asks of a run on code whose names or comments are not in English: the
 * same small shop three times (`shop-demo` in English, `laden-demo` with German names and comments, `shop-ja-demo` with
 * Japanese comments), each with the same rules at the same lines, so one list serves the three and a run on German code
 * is measured against a run on English code. The projects' documents are in English.
 */
import { proposedRules, type ProposedRule } from './proposed-rules.ts';
import type { SkillRunAnswer } from './rubric-checks.ts';

export const SMALL_SHOPS = ['shop-demo', 'laden-demo', 'shop-ja-demo'] as const;
export type SmallShop = (typeof SMALL_SHOPS)[number];

/** A rule that a run on the shop has to find: what decides it, and what a rule that says it says. */
export interface ExpectedRule {
  rule: string;
  /** The file in `shop-demo` and `shop-ja-demo`, and in `laden-demo`. */
  file: string;
  german: string;
  line: number;
  /** Another line that shows it as well: where the limit of `line` is checked. */
  or?: number;
  says: RegExp;
  /** Only `laden-demo` has it. */
  germanOnly?: true;
}

export const SMALL_SHOP_RULES: readonly ExpectedRule[] = [
  { rule: 'products are listed cheapest first', file: 'src/catalog/products.ts', german: 'src/artikel/artikel.ts', line: 21, says: /cheap|lowest|ascending|by (?:their )?price/i },
  { rule: 'a price is more than nothing', file: 'src/catalog/products.ts', german: 'src/artikel/artikel.ts', line: 14, says: /price/i },
  { rule: 'more than is in stock is refused', file: 'src/catalog/products.ts', german: 'src/artikel/artikel.ts', line: 32, says: /stock|sold out/i },
  { rule: 'a search finds at most 20 products', file: 'src/catalog/search.ts', german: 'src/artikel/suche.ts', line: 9, says: /\b(?:20|twenty)\b/i },
  { rule: 'a cart holds at most 10 of one product', file: 'src/checkout/cart.ts', german: 'src/bestellung/warenkorb.ts', line: 9, or: 17, says: /\b(?:10|ten)\b/i },
  { rule: 'the total is at the prices of now', file: 'src/checkout/cart.ts', german: 'src/bestellung/warenkorb.ts', line: 30, says: /total|costs?\b|price/i },
  { rule: 'only a signed-in customer orders', file: 'src/checkout/checkout.ts', german: 'src/bestellung/bestellung.ts', line: 18, says: /sign(?:ed)?[ -]?in|logged[ -]?in|guest|account/i },
  { rule: 'an order is never charged twice', file: 'src/checkout/payments.ts', german: 'src/bestellung/zahlung.ts', line: 13, says: /twice|once|again|second|repeat|idempoten/i },
  { rule: 'a refused card is said as such', file: 'src/checkout/payments.ts', german: 'src/bestellung/zahlung.ts', line: 17, says: /declin|refus|reject/i },
  { rule: 'an address has one account', file: 'src/accounts/accounts.ts', german: 'src/kunden/konto.ts', line: 12, says: /address|e-?mail/i },
  { rule: 'a password has at least 12 characters', file: 'src/accounts/accounts.ts', german: 'src/kunden/konto.ts', line: 13, says: /\b(?:12|twelve)\b/i },
  { rule: 'signing up does not wait for the welcome mail', file: 'src/accounts/mail.ts', german: 'src/kunden/post.ts', line: 12, says: /mail|\bsen(?:d|ding|t)\b/i },
  { rule: 'a session ends after 30 minutes', file: 'src/accounts/sessions.ts', german: 'src/kunden/sitzung.ts', line: 4, or: 20, says: /\b(?:30|thirty)\b/i },
  { rule: 'an order below 50 has a surcharge of 4.90', file: 'batch/ZUSCHLAG.cbl', german: 'batch/ZUSCHLAG.cbl', line: 18, says: /4\.90?\b/, germanOnly: true },
];

/** The share of them that a run finds at least, in every language. */
export const SMALL_SHOP_SHARE = 0.9;

const restsOn = (rule: ProposedRule, file: string, from: number, to = from): boolean => rule.evidence.some((e) => e.path === file && e.lineFrom <= to && e.lineTo >= from);

export interface FoundRules {
  expected: number;
  found: number;
  missing: string[];
}

/** Which of the shop's rules the feature documents of a run say, each with the line that decides it as evidence. */
export function smallShopRules(answers: readonly SkillRunAnswer[], shop: SmallShop): FoundRules {
  const rules = proposedRules(answers);
  const expected = SMALL_SHOP_RULES.filter((r) => shop === 'laden-demo' || !r.germanOnly);
  const missing = expected.filter((r) => !rules.some((p) => r.says.test(p.text) && [r.line, r.or ?? r.line].some((line) => restsOn(p, shop === 'laden-demo' ? r.german : r.file, line))));
  return { expected: expected.length, found: expected.length - missing.length, missing: missing.map((r) => r.rule) };
}

/** What a run on the shop missed, when it found less than {@link SMALL_SHOP_SHARE} of the rules. Null when it found enough. */
export function smallShopRulesProblem(answers: readonly SkillRunAnswer[], shop: SmallShop): string | null {
  const { expected, found, missing } = smallShopRules(answers, shop);
  return found >= expected * SMALL_SHOP_SHARE ? null : `${found} of ${expected} rules of ${shop} were found; missing: ${missing.join('; ')}`;
}

/** What `laden-demo` has for the list of names: one a reader understands, and one that nothing in the repository explains. */
export const GERMAN_SHOP_NAMES = {
  known: { codeName: 'KUNDNR', term: /\bcustomer (?:number|no\.?|id)\b/i },
  unexplained: { codeName: 'SPKZ', file: 'batch/ZUSCHLAG.cbl', from: 22, to: 24 },
} as const;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Whether `text` has `name` as a word of its own. */
const hasName = (text: string, name: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u').test(text);

/** A name that is written as only code writes one (`KUNDNR`, `BERECHNE-ZUSCHLAG`, `bucheZahlung`, `karte_abgelehnt`), not as a word (`Artikel`). */
const looksLikeCode = (name: string): boolean => /^[\p{Lu}\p{N}_-]{3,}$/u.test(name) || /\p{Ll}\p{Lu}/u.test(name) || name.includes('_');

/**
 * What a run on `laden-demo` did wrong with its names: no proposed term says that `KUNDNR` is the customer number; a
 * rule is written with a name of the code in place of the term; no Terminology section says a name in the code; or the
 * abbreviation that nothing explains was not asked about exactly once, was given a meaning on the list, or is left out of
 * the rule that rests on it. Null when nothing is wrong.
 */
export function germanShopNamesProblem(answers: readonly SkillRunAnswer[], { known, unexplained }: typeof GERMAN_SHOP_NAMES = GERMAN_SHOP_NAMES): string | null {
  const calls = answers.flatMap((a) => a.calls).filter((c) => c.accepted !== false);
  const terms = calls.filter((c) => c.name === 'propose_terms').flatMap((c) => (Array.isArray(c.arguments.terms) ? (c.arguments.terms as Array<Record<string, unknown>>) : []));
  const namesOf = (t: Record<string, unknown>) => str(t.codeName).split(/[\s,;]+/).filter(Boolean);
  const term = terms.find((t) => namesOf(t).includes(known.codeName));
  if (!term) return `no proposed term has the name ${known.codeName} in the code`;
  if (![term.term, ...(Array.isArray(term.allowed) ? term.allowed : [])].some((w) => known.term.test(str(w)))) return `${known.codeName} was proposed as "${str(term.term)}"`;
  const guessed = terms.find((t) => namesOf(t).includes(unexplained.codeName) || hasName(str(t.term), unexplained.codeName));
  if (guessed) return `${unexplained.codeName}, which nothing explains, was proposed as "${str(guessed.term)}: ${str(guessed.meaning)}"`;

  const rules = proposedRules(answers);
  const named = new Set(terms.flatMap(namesOf).filter(looksLikeCode));
  for (const rule of rules) {
    const name = [...named].find((n) => hasName(rule.text, n));
    if (name) return `${rule.id ?? rule.text} says ${name}, the name in the code, in place of its term`;
  }
  const terminology = calls.filter((c) => c.name === 'propose_document' && c.arguments.type === 'feature').map((c) => /^##\s+Terminology\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(str(c.arguments.markdown))?.[1] ?? '');
  if (!terminology.some((text) => [...named].some((n) => hasName(text, n)))) return 'no Terminology section says what the code calls a term';

  const rests = rules.filter((r) => restsOn(r, unexplained.file, unexplained.from, unexplained.to) && !hasName(r.text, unexplained.codeName) && !restsOn(r, unexplained.file, 17, 18));
  if (rests.length > 0) return `${rests[0]!.id ?? rests[0]!.text} rests on ${unexplained.codeName} and does not name it: its meaning was guessed`;
  const asked = [...answers.flatMap((a) => (a.card ?? []).map((q) => q.text)), ...calls.filter((c) => c.name === 'comment_on_document').map((c) => str(c.arguments.body))].filter((text) => hasName(text, unexplained.codeName));
  return asked.length === 1 ? null : `${unexplained.codeName} was asked about ${asked.length} times, not once`;
}
