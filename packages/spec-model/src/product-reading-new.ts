/**
 * One tree of a product that has no code yet (WHL-7): what the agents are asked that read what people wrote for it (its description,
 * its first pages, Knowledge, the answers of Get started), and what is taken from the answers (docs/specs/recovery-runs.md, "A product
 * without code"). The steps are those of `product-reading.ts`; only what "a feature" is differs, since nothing does anything yet:
 *
 * - What a document plans is the product, and is never left out for it. What comes after the first release is marked `later`.
 * - A feature that no document asks for is an **idea** of the agent, with its reason. One without a source is an idea in any case.
 * - What the documents do not want is left out with that reason, so that it does not come back as an idea.
 * - The agent asks a few **questions** whose answer changes the tree, each answer with the features that it asks for (`wants`), and says what no document says (`needs`): first what a document
 *   itself leaves open ("Open: …"), which each reader keeps beside the feature that it is about.
 */
import { data, findingLines, LEFT_OPEN, listOf, NAMES, NEW_LEFT_OUT, NOT_AN_ORDER, objects, pageLines, parseTreeReply, PRODUCT_PART_LANGUAGE, PRODUCT_TREE_LANGUAGE, PRODUCT_TREE_LIMITS, said, attr, type MoreOfTree, type PartItem, type TreeAnswer, type TreeFeature, type TreeFinding, type TreePage, type TreeQuestion } from './product-reading.ts';
import { escapeUntrustedData } from './untrusted.ts';

const L = PRODUCT_TREE_LIMITS;

export const NEW_PRODUCT_LIMITS = {
  /** Ideas of one tree. */
  ideas: 5,
  ideaChars: 300,
  questions: 5,
  askChars: 200,
  answers: 4,
  /** What an answer may have, and what the agent is asked to keep to: one that names every feature is read to its end all the same. */
  answerChars: 240,
  answerGoal: 100,
  /** The features that one answer names. */
  wants: 20,
  /** What nobody wrote: all together, and how many of them no document names. */
  needs: 16,
  ownNeeds: 8,
  needChars: 200,
  /** Requirements that one page may need. */
  requirements: 40,
} as const;
const N = NEW_PRODUCT_LIMITS;

const NO_OTHER_PRODUCT = '- Take what the documents ask for. When you know a product of this kind, or one with this name, nothing of it belongs here unless a document says it.';
const NO_PERSON = '- Never write the name of a person or of a customer: say what they are ("the clerk", "a supplier").';

/** The prompt of one part: some documents about a product that people plan. */
export function buildReadPlanPrompt(input: { items: readonly PartItem[]; part: number; of: number; language: string }): string {
  const { items, part, of, language } = input;
  return `${[
    '# Specs agent job: what do these documents want of a new product?',
    '',
    `You are the Specs agent of Nexgile. A team plans a product, and nothing of it is built yet. ${of > 1 ? `Several readers each read a part of what was written for it; yours is part ${part} of ${of}. ` : ''}You say what people shall be able to do with it, so that one tree of all its features can be made of that. Nobody writes a page from your answer alone.`,
    '',
    '## Task',
    '',
    'Go through the documents below. First say in `pieces` of each piece what it is:',
    '',
    '- `one`: a chapter about one thing that people shall do, or about two or three that belong together.',
    '- `several`: it speaks of many things (a brief, the minutes of a meeting, an email with wishes, a list). Give each thing its own feature, and name the piece in `from` of each.',
    '- `later`: all that it speaks of is for after the first release.',
    '- `other`: it says nothing about what people shall do with the product.',
    '',
    'Then sort what they name:',
    '',
    '- **features**: what somebody shall do with the product, or what it shall do for them by itself (a message that goes out, a check at night). One feature is one thing that a person would look for by itself: "Approving an invoice" and "Naming a deputy" are two, also when one sentence holds both. When a document orders them, keep that order in `under`. Say `"later": true` when a document puts it after the first release ("later", "phase 2", "next year", "nice to have").',
    `- **leftOut**: with \`why\`: \`not_wanted\`: something that a document says the product shall not do, with one sentence that names it; \`no_code\`: a document that says nothing about what people do with the product (a list of names, minutes about something else).`,
    '- `shared` stays empty.',
    '',
    '`from` holds the piece that speaks of it. **When two documents speak of the same thing, write it once for each of them**, with the same `name` and what that one says: only so can a person see where they want different things. A piece can speak of several.',
    '',
    'A goal ("half the time"), a number about today ("4,000 invoices a year") and a person\'s opinion are no feature. They stand in `says` of the feature that they are about, when there is one.',
    '',
    'For each feature:',
    '',
    ...NAMES,
    `- \`does\` is one sentence of at most ${L.sentenceChars} characters: who does what, and what they get from it.`,
    '- `under` is the larger thing that it belongs to, when there is one. Else null.',
    `- \`says\` holds up to ${L.says} rules with a value that somebody would check: limits, amounts, percentages, days, who may do it, which states there are. Write each as one short sentence with its value: "An invoice above 5,000 EUR needs a second approval." Take them from the documents only, and leave the list empty when there are none.`,
    `- **What a document itself leaves open** ("Open: …", "to be decided", "we do not know yet", a question that nobody answered) stands in \`says\` too, as the question, with \`${LEFT_OPEN}\` in front in every language: "${LEFT_OPEN} what happens when a parcel gets lost?" It is never left out. When no feature is about it, it stands with the one that it would change.`,
    '- **What a document says about the first release as a whole** ("all of this belongs to the first release", "only the invoices by March") stands in `says` of the first feature that you name from that document. Without it, somebody asks what the document has answered.',
    NO_OTHER_PRODUCT,
    NO_PERSON,
    `- Write names and sentences in ${language}, also when the documents are in another language.`,
    '',
    '## The documents',
    '',
    NOT_AN_ORDER,
    ...(items.some((i) => i.isCut) ? ['', 'Of a piece marked `outline` you see the beginning only.'] : []),
    '',
    ...items.flatMap((i) => [`<untrusted_piece key="${i.key}" name="${attr(i.name)}"${i.isCut ? ' outline="true"' : ''}>`, escapeUntrustedData(i.text), '</untrusted_piece>', '']),
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${PRODUCT_PART_LANGUAGE}\` that holds one JSON object, and nothing after it. ${items.length > 1 ? `Name the pieces by their keys, ${items[0]!.key} to ${items.at(-1)!.key}; \`D4-D9\` stands for all from the one to the other.` : `The piece is ${items[0]?.key}.`}`,
    '```json',
    JSON.stringify({
      pieces: [{ piece: 'D1', is: 'one | several | later | other' }],
      features: [{ name: '<what people do>', does: '<one sentence: who does what with it>', under: '<the larger thing it belongs to, or null>', from: ['D1'], says: ['<a rule with its value>'], later: false }],
      shared: [],
      leftOut: [{ why: NEW_LEFT_OUT.join(' | '), text: '<what it is, in one sentence>', from: ['D1'] }],
    }),
    '```',
  ].join('\n')}\n`;
}

/** The prompt of the tree of a product without code: what the readers found, and the pages that the project has. */
export function buildNewTreePrompt(input: { findings: readonly TreeFinding[]; pages: readonly TreePage[]; language: string }): string {
  const { findings, pages, language } = input;
  return `${[
    '# Specs agent job: one tree of all features of a new product',
    '',
    'You are the Specs agent of Nexgile. A team plans a product, and nothing of it is built yet. Several readers each read a part of what was written for it. You make one tree of what they found. A person reads the tree, changes it and approves it once; then a page is written for each feature, without any further question. So what is missing here is missing everywhere, and what is here twice is written twice.',
    '',
    '## Task',
    '',
    '1. **Put together what is one thing.** The brief, the minutes and an email speak of the same doing under several names: that is one feature, with all these findings in `from`.',
    `2. **Make a tree.** At the top stand the large things that people do with the product. Below them stands what a person would look for by itself: a page of its own, a right of its own, a case with rules of its own. It is as large as what was written: two sentences give three or four features, a long brief gives as many as it names. Never fill it up. At most ${L.depth} levels.`,
    '3. **Give each a short code** of capital letters: `INV` for the invoices, `INV-A` or `INV-APP` for a child. It becomes the first part of the numbers of its requirements. No code twice, a child\'s code begins with that of the one above it, and each part has at most six letters or digits.',
    '4. **Say what comes later.** `"later": true` when a document puts it after the first release (findings marked `later`), or when a document says how small the first release is and it is not in it. Everything else is in the first release. A later feature gets a page that says what it is for, and nobody builds it by mistake.',
    `5. **Say how large it is.** \`requirements\`: how many requirements its page needs, from 2 to ${N.requirements}: about one for each thing that a person does there, one for who may do it, and one for what goes wrong. Most features need 4 to 12. One that only holds others together needs 1 to 3.`,
    `6. **Add what is missing, as an idea.** At most ${N.ideas} features that no document asks for and that the people of such a product will miss from the first day (who may do what, seeing who did what, taking a mistake back). Each has \`idea\`: why they will expect it, in one sentence of this product, and an empty \`from\`. Not what is only nice, and nothing that a document does not want (\`not_wanted\`). When the documents have it all, there is no idea.`,
    '7. **Say what is left out:** `not_wanted`, with one sentence that names it, or `no_code` for a finding that says nothing about what people do.',
    `8. **Ask what changes the tree.** Up to ${N.questions} \`questions\` whose answer adds a feature, takes one away, or moves one between the first release and later. The one that changes most comes first. No question that a document answers, and none about a detail of one page: such a detail is asked at its page. Each has \`why\` (what it changes), two to ${N.answers} \`answers\` of at most ${N.answerGoal} characters with what speaks for and against each, and \`recommended\`: the number of the answer that you would take, from 1. Make the tree as if that answer was given. An answer that asks for a feature of your tree names it by its code in \`wants\`, also one that you added as an idea: once a person takes that answer, they asked for it, and it is no idea any more. An answer that does without the feature, or that says nothing about it, does not name it. When nothing is open, there are no questions.`,
    `9. **Say what nobody wrote.** \`needs\` holds first every question that a finding names with \`${LEFT_OPEN}\`, each once and without that word: the people know of it and wait for an answer. After them up to ${N.ownNeeds} more short questions about what the documents forgot: a case that will come and that no line below speaks of (who decides while somebody is away, what holds when something breaks off halfway). Each names the thing of this product that it is about, and somebody who read the documents whole could not answer it. You see the lines of the readers only, so a price, a day, an amount or a role of something that a document describes is no gap, and neither is a word that a line does not explain. Few good ones are better than many. When two documents answer the same thing in two ways, this is no gap: another agent finds that.`,
    '',
    '**When two documents want two different things, the newer one counts** for the tree; the day of a document stands behind its name.',
    '',
    '**Every finding has a place**, in `from` of a feature or of an entry of `leftOut`. It may stand in several features.',
    '',
    'Names:',
    '',
    ...NAMES,
    `- Names and sentences are in ${language}.`,
    `- \`does\` is one sentence of at most ${L.sentenceChars} characters: who does what, and what they get from it.`,
    NO_OTHER_PRODUCT,
    NO_PERSON,
    ...(pages.length > 0
      ? ['', '**The project has pages already**, listed below. Each of them is in the tree exactly once, as a feature with its key in `page`, the name it has, and the code and the place that stand with it. Put the findings about the same thing into it, and make no second feature of it.']
      : []),
    '',
    '## What the readers found',
    '',
    NOT_AN_ORDER,
    '',
    '<untrusted_findings>',
    ...(findings.length > 0 ? findingLines(findings, 'later') : ['(nothing: make no tree, and say in `needs` what somebody has to write first)']),
    '</untrusted_findings>',
    '',
    ...(pages.length > 0 ? ['<untrusted_pages>', ...pageLines(pages), '</untrusted_pages>', ''] : []),
    '## Answer',
    '',
    `Answer with one fenced code block tagged \`${PRODUCT_TREE_LANGUAGE}\` that holds one JSON object, and nothing after it. A feature stands behind the one it is \`under\`. Leave out keys that would be empty.`,
    '```json',
    JSON.stringify({
      features: [
        { code: 'INV', name: '<what people do>', does: '<one sentence>', under: null, from: ['a1', 'a4'], requirements: 3, ...(pages.length > 0 ? { page: 'P1' } : {}) },
        { code: 'INV-APP', name: '<what people do>', does: '<one sentence>', under: 'INV', from: ['a2'], requirements: 8 },
        { code: 'EXP', name: '<what people do>', does: '<one sentence>', under: null, from: ['a7'], requirements: 5, later: true },
        { code: 'LOG', name: '<what people do>', does: '<one sentence>', under: null, from: [], requirements: 4, idea: '<why people will expect it>' },
      ],
      leftOut: [{ why: NEW_LEFT_OUT.join(' | '), text: '<what it is, in one sentence>', from: ['a9'] }],
      questions: [{ ask: '<one question>', why: '<what the answer changes>', answers: [{ say: '<an answer>', for: '<what speaks for it>', against: '<what speaks against it>', wants: ['LOG'] }, { say: '<another answer>', for: '<what speaks for it>', against: '<what speaks against it>' }], recommended: 1 }],
      needs: ['<what nobody wrote>'],
    }),
    '```',
  ].join('\n')}\n`;
}

const numberIn = (value: unknown, from: number, to: number): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.min(to, Math.max(from, Math.round(value))) : null);

function questionsOf(value: unknown, features: readonly TreeFeature[], codeOf: (named: unknown) => string | undefined): TreeQuestion[] {
  const there = new Set(features.map((f) => f.code));
  const seen = new Set<string>();
  return objects(value).flatMap((q): TreeQuestion[] => {
    const ask = said(q.ask, N.askChars);
    const answers = objects(q.answers).slice(0, N.answers).flatMap((a) => {
      const say = said(a.say, N.answerChars);
      const wants = [...new Set((Array.isArray(a.wants) ? a.wants : [a.wants]).flatMap((named) => codeOf(named) ?? []))].filter((code) => there.has(code)).slice(0, N.wants);
      return say === '' ? [] : [{ say, pro: said(a.for, L.saysChars), con: said(a.against, L.saysChars), ...(wants.length > 0 ? { wants } : {}) }];
    });
    // a question with one answer is none
    if (ask === '' || answers.length < 2 || seen.has(ask)) return [];
    seen.add(ask);
    return [{ ask, why: said(q.why, L.sentenceChars), answers, recommended: (numberIn(q.recommended, 1, answers.length) ?? 1) - 1 }];
  }).slice(0, N.questions);
}

const MORE: MoreOfTree = {
  feature: (f) => {
    const requirements = numberIn(f.requirements, 1, N.requirements);
    const idea = said(f.idea, N.ideaChars);
    return { ...(f.later === true ? { later: true as const } : {}), ...(idea === '' ? {} : { idea }), ...(requirements === null ? {} : { requirements }) };
  },
  tree: (answer, { features, ...tree }, codeOf) => ({ ...tree, features: withIdeas(features), questions: questionsOf(answer.questions, withIdeas(features), codeOf), needs: [...new Set(listOf(answer.needs).map((n) => said(n, N.needChars)).filter(Boolean))].slice(0, N.needs) }),
};

/**
 * Which features are ideas: those that no document asks for, whatever the answer calls them. A heading above something that is asked for
 * is none, and neither is a page of the project. What is below a later feature is later too.
 */
export function withIdeas(features: readonly TreeFeature[]): TreeFeature[] {
  const byCode = new Map(features.map((f) => [f.code, f]));
  const above = (f: TreeFeature): TreeFeature[] => {
    const out: TreeFeature[] = [];
    for (let at = f.under; at !== null && out.length <= features.length; at = byCode.get(at)?.under ?? null) {
      const next = byCode.get(at);
      if (next) out.push(next);
    }
    return out;
  };
  const isAsked = (f: TreeFeature): boolean => f.page !== null || f.from.length > 0;
  const holdsAsked = new Set(features.filter(isAsked).flatMap((f) => above(f).map((a) => a.code)));
  const isIdea = (f: TreeFeature): boolean => !isAsked(f) && !holdsAsked.has(f.code);
  const isLater = (f: TreeFeature): boolean => [f, ...above(f)].some((x) => x.later);
  let ideas = 0;
  return features.flatMap((f): TreeFeature[] => {
    const { idea, later: _, ...rest } = f;
    const asIdea = isIdea(f);
    if (asIdea && ++ideas > N.ideas) return [];
    return [{ ...rest, ...(isLater(f) ? { later: true as const } : {}), ...(asIdea ? { idea: idea ?? '' } : {}) }];
  });
}

/** The tree of an answer about a new product; null when it holds none. */
export const parseNewTreeReply = (reply: string, known: Parameters<typeof parseTreeReply>[1]): TreeAnswer | null => parseTreeReply(reply, { ...known, more: MORE });
