/**
 * RUL-2: how far a rule of a feature document can be relied on. "The limit is 5" stands in the code; "because of the
 * bank's rules" was guessed; in the text both read the same.
 *
 * - `read`: lines of code say it, and the server compared them with their file.
 * - `concluded`: the agent followed it from several places or from names, and says why in one sentence.
 * - `observed`: DBR-10: somebody saw it on a screen of a program whose source is lost. Nobody knows what the code does
 *   for the values that were not tried.
 * - `confirmed`: a person said that it is right, of these words.
 * - `without_evidence`: none of these.
 *
 * Every state is of the words it was said of: when they change in anything but spaces and case ({@link ruleKey}), it no
 * longer holds. The platform works the state out in one query (`apps/platform-api/src/specs/rule-certainty.ts`). Pure
 * and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';

export const RULE_CERTAINTIES = ['read', 'concluded', 'observed', 'confirmed', 'without_evidence'] as const;
export type RuleCertainty = (typeof RULE_CERTAINTIES)[number];

/** The states an agent may give a rule. Only a person confirms one. */
export const AGENT_RULE_CERTAINTIES = ['read', 'concluded'] as const satisfies readonly RuleCertainty[];
export type AgentRuleCertainty = (typeof AGENT_RULE_CERTAINTIES)[number];

/** The longest sentence that says why a rule was concluded. */
export const RULE_REASON_MAX_CHARS = 300;

/**
 * DPH-4: the reason beside a rule for which an agent named no source, and did not say either that it concluded it. In full depth the page
 * says so at its line: a guess never reads like something that somebody asked for. In the language of the document.
 */
export const NO_SOURCE_NAMED: Readonly<Record<SpecLanguage, string>> = {
  en: 'The agent named no source for it.',
  de: 'Der Agent hat keine Quelle dafür genannt.',
  fr: "L'agent n'a nommé aucune source pour cela.",
};
const NO_SOURCE_WORDS: ReadonlySet<string> = new Set(Object.values(NO_SOURCE_NAMED));
/** Whether a reason is that of the platform and not one that an agent gave. */
export const isNoSourceNamed = (reason: string | null | undefined): boolean => reason != null && NO_SOURCE_WORDS.has(reason);

/** DPH-5: the reason beside a criterion that the check of depth wrote since it follows from other words of the page. In the language of the document. */
const FOLLOWS: Readonly<Record<SpecLanguage, (words: string) => string>> = {
  en: (words) => `It follows from “${words}” on this page.`,
  de: (words) => `Es folgt aus „${words}“ auf dieser Seite.`,
  fr: (words) => `Cela découle de « ${words} » sur cette page.`,
};
export function followsFromPage(words: string, language: SpecLanguage): string {
  const line = Array.from(words.replace(/\s+/g, ' ').trim());
  const room = RULE_REASON_MAX_CHARS - Array.from(FOLLOWS[language]('')).length;
  return FOLLOWS[language](line.length > room ? `${line.slice(0, room - 1).join('')}…` : line.join(''));
}

export interface RuleCertaintyCounts {
  read: number;
  concluded: number;
  observed: number;
  confirmed: number;
  withoutEvidence: number;
}

export const NO_RULES: Readonly<RuleCertaintyCounts> = Object.freeze({ read: 0, concluded: 0, observed: 0, confirmed: 0, withoutEvidence: 0 });

const COUNTED = { read: 'read', concluded: 'concluded', observed: 'observed', confirmed: 'confirmed', without_evidence: 'withoutEvidence' } as const satisfies Record<RuleCertainty, keyof RuleCertaintyCounts>;

/** How many of the rules are in each state. */
export function countRules(states: Iterable<RuleCertainty>): RuleCertaintyCounts {
  const counts = { ...NO_RULES };
  for (const s of states) counts[COUNTED[s]]++;
  return counts;
}

export const rulesIn = (c: RuleCertaintyCounts): number => c.read + c.concluded + c.observed + c.confirmed + c.withoutEvidence;

/** Whether anybody said anything of these rules: a team that writes its features by hand sees no marks and no numbers. */
export const isMarked = (c: RuleCertaintyCounts): boolean => c.read + c.concluded + c.observed + c.confirmed > 0;

/** `42 rules: 30 read, 9 concluded, 3 confirmed`: the numbers as agents and their reports are given them. */
export function ruleCountsText(c: RuleCertaintyCounts): string {
  const n = rulesIn(c);
  const parts = [`${c.read} read`, `${c.concluded} concluded`, ...(c.observed > 0 ? [`${c.observed} seen on a screen`] : []), `${c.confirmed} confirmed`, ...(c.withoutEvidence > 0 ? [`${c.withoutEvidence} with no code named`] : [])];
  return `${n} rule${n === 1 ? '' : 's'}: ${parts.join(', ')}`;
}
