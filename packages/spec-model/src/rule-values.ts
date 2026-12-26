/**
 * What a rule of a feature document says when a value in it differs between the variants of the product (SCP-10):
 *
 * ```
 * - REQ-RLP-006: From {Events for reduction} events on, the replay costs 5 percent less.
 *   _Value: Events for reduction: 500; BANK: 250_
 * ```
 *
 * The words alone name the number and do not say it, and the line that says it is no rule. So a rule that stands
 * without its document has the values behind its words: `From {Events for reduction} events on, the replay costs 5
 * percent less. (Events for reduction: 500; BANK: 250)`. That is the text the platform keeps of it. It is what a
 * person confirms, what evidence was read for and what a test case tests, so another number is another wording: what
 * was said of 500 says nothing of 400.
 *
 * Pure and browser-safe.
 */
import { FEATURE_RULE_MAX_CHARS, parseFeatureRules, type FeatureRule } from './feature-rules.ts';
import { variantKey, variantValueText } from './variant-marks.ts';
import { hasVariantMarks, placeholdersIn, ValueFinder, variantUnits } from './variant-view.ts';

/** What the words of a rule keep of its length at least, however long its values are. */
const WORDS_CHARS = 2_000;
const cut = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, max).replace(/[\ud800-\udbff]$/, ''));

/** The names in the braces of a rule, each once. */
function namesIn(words: string): string[] {
  const names = new Map<string, string>();
  for (const name of placeholdersIn(words)) if (!names.has(variantKey(name))) names.set(variantKey(name), name);
  return [...names.values()];
}

/** The rules of a feature document as `parseFeatureRules` reads them, each text with the values behind it that its words name. */
export function rulesWithValues(markdown: string): FeatureRule[] {
  const rules = parseFeatureRules(markdown);
  if (!hasVariantMarks(markdown) || !rules.some((r) => r.text.includes('{'))) return rules;
  const units = variantUnits(markdown, 'feature');
  const finder = new ValueFinder(units);
  return rules.map((rule) => {
    const at = units.findIndex((u) => u.line === rule.line);
    const values = at < 0 ? [] : namesIn(rule.text).flatMap((name) => {
      const found = finder.find(name, at)?.value;
      return found && (found.base !== null || found.entries.length > 0) ? [variantValueText({ ...found, name })] : [];
    });
    if (values.length === 0) return rule;
    const said = cut(values.join(') ('), FEATURE_RULE_MAX_CHARS - Math.min(rule.text.length, WORDS_CHARS) - 3);
    return { ...rule, text: `${cut(rule.text, FEATURE_RULE_MAX_CHARS - said.length - 3)} (${said})` };
  });
}

/** A rule's text as its words and the values behind them, `(Events for reduction: 500; BANK: 250)`, or '' without any. */
function parts(text: string): { words: string; values: string } {
  if (!text.endsWith(')') || !text.includes('{')) return { words: text, values: '' };
  for (const name of namesIn(text)) {
    const at = text.lastIndexOf(` (${name}: `);
    // the first name of the words that has a value is the first of the values
    if (at > 0 && text.indexOf(`{${name}}`) < at) return { words: text.slice(0, at), values: text.slice(at + 1) };
  }
  return { words: text, values: '' };
}

/** The words of a rule as its line in the document has them: without the values behind them. */
export const ruleWords = (text: string): string => parts(text).words;

/** The values behind a rule's words by the names in its braces, what is for all first; empty for a rule without any. */
export function valuesOfRule(text: string): Map<string, string[]> {
  const { words, values } = parts(text);
  const out = new Map<string, string[]>();
  if (values === '') return out;
  for (const part of values.slice(1, -1).split(') (')) {
    const name = namesIn(words).find((n) => part.startsWith(`${n}: `));
    if (name) out.set(name, part.slice(name.length + 2).split('; '));
  }
  return out;
}

/** Other words for a rule, with the values its own text has for what they name: as the platform keeps the rule once they stand in the document. */
export function rewordedRule(text: string, right: string): string {
  const { values } = parts(text);
  const words = ruleWords(right);
  if (values === '') return words;
  const named = namesIn(words).map(variantKey);
  const kept = values.slice(1, -1).split(') (').filter((part) => named.some((n) => variantKey(part).startsWith(`${n}: `)));
  return kept.length === 0 ? words : `${words} (${kept.join(') (')})`;
}
