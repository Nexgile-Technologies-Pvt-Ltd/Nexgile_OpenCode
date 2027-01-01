/**
 * LNG-3: the languages acceptance criteria can be written in, one entry for each: the EARS keywords, the headings, the
 * six patterns with their examples, and the words the checks look for. The parser (`ears.ts`, `ears-translated.ts`), the
 * grammar (`grammar/spec/`), the analysis (`analyze.ts`), the templates and the agent's guides read this one list, so a
 * language is added here and nowhere else.
 *
 * - IDs never change with the language: `3.1`, `AC-CHK-003.1`, `REQ-CHK-003`, and `C1`, `E1`, `U1` of a bug report.
 *   The keys of `tasks.md` (`_Requirements:_`, `_Depends:_`, …) stay as they are too.
 * - Headings are read in every language whatever a document's language is ({@link headingIs}), so test cases,
 *   traceability, tasks and drift checks read a document without being told its language.
 * - A document's language is {@link documentLanguage}: its own front matter, else what its criteria are written in,
 *   else the project's setting, else English.
 * - The parts under `checks` may be missing in a language: that check is then left out and named
 *   ({@link unavailableChecks}), never run with another language's words.
 *
 * Pure and browser-safe.
 */

/** The languages, in the order a list shows them. */
export const SPEC_LANGUAGES = ['en', 'de', 'fr'] as const;
export type SpecLanguage = (typeof SPEC_LANGUAGES)[number];
export type TranslatedLanguage = Exclude<SpecLanguage, 'en'>;
export const DEFAULT_SPEC_LANGUAGE: SpecLanguage = 'en';

export function isSpecLanguage(value: unknown): value is SpecLanguage {
  return typeof value === 'string' && (SPEC_LANGUAGES as readonly string[]).includes(value);
}

export type EarsPatternId = 'ubiquitous' | 'event' | 'state' | 'unwanted' | 'optional' | 'complex';

/** The parts of a pattern a person fills in. */
export type EarsPart = 'trigger' | 'state' | 'condition' | 'feature' | 'system' | 'response';

/** The headings and labels a spec document has. */
export type SpecHeadingId =
  | 'document'
  | 'introduction'
  | 'terminology'
  | 'requirements'
  | 'requirement'
  | 'userStory'
  | 'criteria'
  | 'behaviourRules'
  | 'bugfixDocument'
  | 'current'
  | 'expected'
  | 'unchanged'
  | 'rootCause';

export interface HeadingWords {
  /** As the templates write it. */
  text: string;
  /** How it is read, from the start of a heading without its number, title or emphasis; upper and lower case alike. */
  read: string;
}

/** Why a word cannot be tested, with the hint the analysis gives. */
export type VagueKind = 'speed' | 'usability' | 'suitability' | 'quality' | 'amount' | 'frequency' | 'comparison' | 'absolute' | 'unit' | 'open' | 'undecided' | 'todo' | 'verb';

export const VAGUE_HINTS: Readonly<Record<VagueKind, string>> = {
  speed: 'give a time limit, e.g. "within 200 ms"',
  usability: 'state the observable behaviour instead',
  suitability: 'say exactly what is appropriate or required',
  quality: 'give a measurable target',
  amount: 'give a number or a limit',
  frequency: 'give the exact condition or interval',
  comparison: 'say how much, with a number that a test can measure',
  absolute: 'nothing can prove this: say how often it may fail, or for how long, and in which period',
  unit: 'say what is counted, e.g. "within 5 seconds"',
  open: 'list every case explicitly',
  undecided: 'decide it, or write what is open and who decides it',
  todo: 'decide it, or write what is open and who decides it',
  verb: 'describe the concrete response instead of "support/handle/manage"',
};

/**
 * What stands in quotation marks or in code is a name, such as a button "Secure erase", or a message, such as "Shall I call a
 * colleague?": its words are not the criterion's own. (The mark after a digit is inches: a 7" tablet.)
 */
const NAMED = /(?<!\d)"[^"\n]{1,400}"|“[^”\n]{1,400}”|„[^“”\n]{1,400}[“”]|«[^»\n]{1,400}»|`[^`\n]{1,400}`/g;
const HAS_NAMES = /["“„«`]/;
export const withoutNames = (text: string): string => (HAS_NAMES.test(text) ? text.replace(NAMED, '"x"') : text);
/** The text with an x for each letter of its names and messages: every other word keeps its place. */
export const maskNames = (text: string): string => (HAS_NAMES.test(text) ? text.replace(NAMED, (name) => `"${'x'.repeat(name.length - 2)}"`) : text);

/**
 * Where a criterion names what it rests on, `… (Source: Fees 2026.pdf, Limits)` or `… . Source: Fees 2026.pdf, section "Limits".`
 * at its end, the words are a file's and not the criterion's own.
 */
const CITED = /(?:(?<!\s)\s+)?\((?:Sources?|Knowledge|Quellen?)\s?:\s(?:[^()]|\([^()]*\))*\)|(?=[sq])(?<=[.!?]["”)]?\s+)(?:Sources?|Quellen?)\s?:\s.*$/gis;
export const withoutCitations = (text: string): string => (/\b(?:source|knowledge|quelle)/i.test(text) ? text.replace(CITED, '').trimEnd() : text);

/** What `withoutCitations` leaves out, as it was written: `(Source: Fees.pdf, Limits)` or `Source: Fees.pdf`. */
export const citationsIn = (text: string): string[] => (text.match(CITED) ?? []).map((cited) => cited.trim());

/** Where a link leads: `…/items/ALP-3` in a mention of a work item, or an address as it stands. */
const ADDRESSES = /(?<=\])\(\s*(?:<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[^\s<>()]+/giu;
const MAY_HOLD_ADDRESS = /\]\(|:\/\/|www\./i;
/** The text without the addresses of its links: the words of an address are not the criterion's own. */
export const withoutAddresses = (text: string): string => (MAY_HOLD_ADDRESS.test(text) ? text.replace(ADDRESSES, '') : text);

/** "how many" asks for a number and "that many" repeats one: neither leaves it open. */
const ASKED = /(?<![\p{L}\p{N}])(?:how|wie)\s+$/iu;
const REPEATED = /(?<![\p{L}\p{N}])(?:that|as|so)\s+$/iu;

/** All vague words of a language in one pattern: most criteria have none, and one search says so. */
const ANY_VAGUE = new Map<SpecLanguage, RegExp>();
function anyVague(language: SpecLanguage): RegExp {
  let any = ANY_VAGUE.get(language);
  if (!any) {
    const words = Object.values(EARS_LANGUAGES[language].checks.vague ?? {});
    any = words.length > 0 ? new RegExp(words.map((w) => `(?:${w.source})`).join('|'), language === 'en' ? 'i' : 'iu') : /(?!)/;
    ANY_VAGUE.set(language, any);
  }
  return any;
}

/** The words of a criterion that no test can check, the first of each kind; a word of two kinds ("schneller") once. */
export function vagueWords(text: string, language: SpecLanguage): Array<{ kind: VagueKind; word: string }> {
  const plain = withoutAddresses(withoutNames(withoutCitations(text)));
  const found: Array<{ kind: VagueKind; word: string }> = [];
  const places = new Set<number>();
  if (!anyVague(language).test(plain)) return found;
  for (const [kind, words] of Object.entries(EARS_LANGUAGES[language].checks.vague ?? {}) as Array<[VagueKind, RegExp]>) {
    for (const match of plain.matchAll(new RegExp(words, `${words.flags}g`))) {
      const before = plain.slice(0, match.index);
      if (ASKED.test(before) || (kind === 'amount' && REPEATED.test(before))) continue;
      if (!places.has(match.index)) found.push({ kind, word: match[0] });
      places.add(match.index);
      break;
    }
  }
  return found;
}

/** An edge case a requirement's subject usually needs. */
export type EdgeCaseId = 'invalid-input' | 'failure' | 'empty-state' | 'limits' | 'permissions' | 'concurrency';

/** What the analysis says when a requirement misses an edge case. */
export const EDGE_CASE_MESSAGES: Readonly<Record<EdgeCaseId, string>> = {
  'invalid-input': 'takes user input but no criterion says what happens with invalid, empty or oversized input',
  failure: 'depends on I/O (network, storage or another service) but no criterion covers a failure or timeout',
  'empty-state': 'shows a collection but no criterion covers the empty state',
  limits: 'names a limit or quantity but no criterion says what happens at or beyond it',
  permissions: 'involves access rights but no criterion covers a user without permission',
  concurrency: 'is shared or concurrent but no criterion covers two changes at the same time',
};

export interface EdgeCaseWords {
  /** The subject that needs the edge case. */
  when: RegExp;
  /** What the criteria mention once it is covered. */
  covered: RegExp;
  /** A criterion to start from. */
  suggestion: string;
}

export interface QuantityUnit {
  /** The unit as a regular expression source. */
  read: string;
  /** What amounts of it are compared as, and how many of that one of it is. */
  unit: string;
  factor?: number;
}

/** The checks that need a language's words, by the names {@link unavailableChecks} gives. */
export const LANGUAGE_CHECKS = ['vague', 'pronoun', 'compound', 'edgeCases', 'quantities', 'userStory'] as const;
export type LanguageCheck = (typeof LANGUAGE_CHECKS)[number];

/** What each check of a language finds, as a sentence names it. */
export const LANGUAGE_CHECK_NAMES: Readonly<Record<LanguageCheck, string>> = {
  vague: 'vague words',
  pronoun: 'words such as "it" that do not say what is meant',
  compound: 'more than one behaviour in a criterion',
  edgeCases: 'missing edge cases',
  quantities: 'different limits for the same behaviour',
  userStory: 'the form of a user story',
};

export interface EarsLanguage {
  /** The language in itself: "Deutsch". */
  name: string;
  /** Its English name, for prompts and the checks' sentences. */
  englishName: string;
  keywords: {
    /** Each clause's keyword; the first is the one the templates write, the others are read too. */
    while: readonly string[];
    when: readonly string[];
    if: readonly string[];
    where: readonly string[];
    then: readonly string[];
    /** SHALL, as it is written for one and for several. */
    shall: readonly string[];
    /** SHALL NOT and SHALL CONTINUE TO, as the messages and guides name them. */
    shallNot: string;
    continues: string;
  };
  /** Words people write where SHALL belongs. */
  weakModals: readonly string[];
  /** What a subject starts with (`the`, `das`, `le`). */
  articles: readonly string[];
  headings: Readonly<Record<SpecHeadingId, HeadingWords>>;
  /** What stands before a heading's colon: French puts a space there. */
  beforeColon: '' | ' ';
  /** The text of a user story, with its placeholders. */
  userStory: string;
  /** The placeholder of a requirement's title. */
  requirementTitle: string;
  /** The parts' placeholders, as the templates below write them. */
  parts: Readonly<Record<EarsPart, string>>;
  patterns: Readonly<Record<EarsPatternId, { template: string; example: string }>>;
  /** Words that say little about what a criterion is about, left out when two criteria are compared (never a "not"). */
  stopWords: readonly string[];
  checks: {
    /** Words that make a criterion untestable unless quantified, by the hint they get. */
    vague?: Readonly<Partial<Record<VagueKind, RegExp>>>;
    /** A response or a subject that starts with a word such as "it". */
    pronoun?: {
      response: RegExp;
      subject: RegExp;
      /** The response starts with its object ("MUSS der Prüfstand sie annehmen"): the clause before it names what is meant. */
      objectFirst: boolean;
    };
    /** A second behaviour in one response. */
    compound?: RegExp;
    /** "refuse the pause and show that …": a refusal and the message that says so are one behaviour. */
    refusal?: RegExp;
    edgeCases?: Readonly<Record<EdgeCaseId, EdgeCaseWords>>;
    /** Units of amounts, and the marks between thousands and before decimals. */
    quantities?: { units: readonly QuantityUnit[]; thousands: string; decimal: string };
    /** "As a …, I want …, so that …". */
    userStory?: RegExp;
  };
}

/** Where a word starts and ends in any script (`\b` knows only A to Z). */
const START = '(?<![\\p{L}\\p{M}\\p{N}_-])';
const END = '(?![\\p{L}\\p{M}\\p{N}_-])';
const word = (source: string) => new RegExp(`${START}(?:${source})${END}`, 'iu');
/** The start of a word only: German puts words together. */
const stem = (source: string) => new RegExp(source, 'iu');

const LATIN_UNITS: readonly QuantityUnit[] = [
  { read: 'ms', unit: 'second', factor: 1 / 1000 },
  { read: 's', unit: 'second' },
  { read: 'min', unit: 'second', factor: 60 },
  { read: 'h', unit: 'second', factor: 3600 },
  { read: '%', unit: 'percent' },
];

const en: EarsLanguage = {
  name: 'English',
  englishName: 'English',
  keywords: {
    while: ['WHILE'],
    when: ['WHEN'],
    if: ['IF'],
    where: ['WHERE'],
    then: ['THEN'],
    shall: ['SHALL'],
    shallNot: 'SHALL NOT',
    continues: 'SHALL CONTINUE TO',
  },
  weakModals: ['should', 'must', 'will', 'can', 'may'],
  articles: ['the'],
  headings: {
    document: { text: 'Requirements Document', read: 'requirements(?:\\s+document)?' },
    introduction: { text: 'Introduction', read: 'introduction|overview' },
    terminology: { text: 'Terminology', read: 'terminology|glossary' },
    requirements: { text: 'Requirements', read: 'requirements' },
    requirement: { text: 'Requirement', read: 'requirement' },
    userStory: { text: 'User Story:', read: 'user\\s+story' },
    criteria: { text: 'Acceptance Criteria', read: 'acceptance\\s+criteria' },
    behaviourRules: { text: 'Behaviour and rules', read: '(?:feature\\s+)?behaviou?rs?\\s+(?:and|&)\\s+rules' },
    bugfixDocument: { text: 'Bugfix Document', read: 'bug\\s*fix(?:\\s+(?:spec|document))?' },
    current: { text: 'Current Behaviour', read: '(?:current|actual|observed)\\s+behaviou?rs?' },
    expected: { text: 'Expected Behaviour', read: '(?:expected|desired|correct)\\s+behaviou?rs?' },
    unchanged: { text: 'Unchanged Behaviour', read: '(?:unchanged|preserved|existing|regression)\\s+behaviou?rs?' },
    rootCause: { text: 'Root Cause', read: 'root\\s*cause(?:\\s+analysis)?' },
  },
  beforeColon: '',
  userStory: 'As a <role>, I want <capability>, so that <benefit>',
  requirementTitle: '<requirement title>',
  parts: {
    trigger: '<trigger>',
    state: '<state>',
    condition: '<unwanted condition>',
    feature: '<feature is included>',
    system: '<system>',
    response: '<response>',
  },
  patterns: {
    event: {
      template: 'WHEN <trigger> THEN THE <system> SHALL <response>',
      example: 'WHEN the user submits the sign-in form THEN THE system SHALL validate the email and password',
    },
    unwanted: {
      template: 'IF <unwanted condition> THEN THE <system> SHALL <response>',
      example: 'IF the password is wrong three times THEN THE system SHALL lock the account for 15 minutes',
    },
    state: {
      template: 'WHILE <state> THE <system> SHALL <response>',
      example: 'WHILE a file is uploading THE system SHALL show the upload progress',
    },
    optional: {
      template: 'WHERE <feature is included> THE <system> SHALL <response>',
      example: 'WHERE two-factor sign-in is enabled THE system SHALL ask for a one-time code',
    },
    ubiquitous: {
      template: 'THE <system> SHALL <response>',
      example: 'THE system SHALL store passwords only as salted hashes',
    },
    complex: {
      template: 'WHILE <state> WHEN <trigger> THEN THE <system> SHALL <response>',
      example: 'WHILE the editor is offline WHEN the user saves THEN THE system SHALL queue the change for sync',
    },
  },
  stopWords: 'a an the to of and or in on for with by is are be when then if while where shall system user users it its that this as at from into'.split(' '),
  checks: {
    vague: {
      // Some are part of a thing's name: a clean-up, a fast-forward merge, a many-to-many relation, a best-before date
      speed: /\b(fast(?![- ]forward)|quick(?![- ]start\b)(ly)?|rapid(ly)?|slow(?![- ]query log)(ly)?|responsive|real[- ]time(?![- ]clock)|(?<!\b(?:UTC|same|that|this|given|each) )instant(?! (?:of|in|at)\b)(?![- ]messag)(ly)?|immediately|promptly|timely|without (?:undue )?delay|in good time|as soon as possible|asap|(?:short|long) (?:time|timeout|period|while|delay))\b/i,
      // "as the person is used to it": a test cannot know what somebody is used to ("the key is used to sign in" says what it is for)
      usability: /\b((?:is|are) used to(?=\s+(?:it|them|this|that)\b|\s*(?:$|[.,;:)]))|user[- ]friendly|easy|easily|simple|simply|intuitive(ly)?|seamless(ly)?|(?<!\b(?:shall|to|not) )clean(?![- ]?up\b)|nice|modern|clear (?:message|text|error|feedback|hint|explanation|wording))\b/i,
      suitability: /\b(appropriate(ly)?|adequate(ly)?|reasonable|reasonably|suitable|sufficient(ly)?|proper(ly)?|correct(ly)?|relevant|enough|useful|meaningful|important|usual|(?:un)?necessarily|unnecessary|as needed|as required|if necessary|(?:if|when|where) (?:possible|applicable)|as (?:applicable|appropriate)|as far as (?:possible|practicable|feasible|reasonable))\b/i,
      quality: /\b(robust|flexible|scalable|efficient(ly)?|reliable|secure(ly)?|optimal|optimi[sz]ed?|best(?![- ]before\b)|as [\w-]+ as possible|good(?! time\b)|high[- ]quality|highly available|maintainable|performs? well|state[- ]of[- ]the[- ]art)\b|(?<=\bshall )(?:improve|minimi[sz]e(?! the (?:window|dialog|panel|pane)\b)|maximi[sz]e(?! the (?:window|dialog|panel|pane)\b)|(?:try|attempt) to)\b/i,
      amount: /\b(some|several|(?<!-to-)many(?!-to-)|few|various|numerous|(?<!\bat )most|a lot of|large|small|big|huge|minimal|maximal|approximately|roughly|(?:about|around)(?= \d))\b/i,
      frequency: /\b((?<!\b(?:how|more|less) )often|usually|normally|typically|generally|sometimes|occasionally|frequently|regularly|(?:at|in) regular intervals|from time to time|rarely|periodically)\b/i,
      comparison: /\b(?:faster|slower|better|worse|easier|simpler|cheaper|(?:uses?|needs?|takes?) (?:less|fewer)|(?:less|more|fewer)(?: [\w-]+){1,2} than (?:today|now|before|the (?:old|current|previous))|(?:like|as) (?:in )?the (?:old|current|previous) (?:system|version|app|application|software|program))\b(?! than \d)/i,
      absolute: /\bnever (?:fails?|crash(?:es)?|goes? down)\b|\b100 ?% (?:of the time|available|availability|uptime)|\bat (?:all|any) times?\b/i,
      // "within 5.", "for 15 THEN": a time or a number of what? A year stands alone.
      unit: /\b(?:within|for|after|every)\s+(?!(?:19|20)\d\d\b)\d+(?:[.,]\d+)?(?=\s*(?:THEN\b|[;,]\s|[.;]?\s*$))/i,
      open: /\b(?:etc\.?|and so on|and\/or)\b/i,
      undecided: /\b(?:TBD|TBC|to be (?:decided|defined|confirmed))\b|\?{2,}/i,
      // A TODO placeholder is written in capitals: "a todo with a title" (a todo-list app) is a word, not a gap
      todo: /\b(TODO|FIXME)\b/,
      // the verb: "the support team" and "contact support" name people
      verb: /\b(?:handles?|manages?|copes? with|(?<!\b(?:the|our|a|an|and|or|by|from|with|contacts?|asks?|tells?|calls?|notif(?:y|ies)|customer|technical|phone|premium|level) )supports?(?![- ](?:teams?|desks?|staff|agents?|people|persons?|members?|engineers?|cent(?:er|re)s?|cases?|tickets?|requests?|hotlines?|contacts?|pages?|hours|portals?|tools?)\b))\b/i,
    },
    pronoun: { response: /^(it|they|this|that|these|those)\b/i, subject: /^(it|they|this)\b/i, objectFirst: false },
    // Two behaviours in one criterion are hard to test separately.
    compound: /\b(and|also)\s+(?:then\s+)?(?:shall\s+)?(show|display|send|save|store|create|delete|update|notify|redirect|log|return|open|close|start|stop)\b/i,
    refusal: /^(?:refuse|reject|deny|decline|block|keep|leave)\b.*?\band\s+(?:show|display|return|notify|tell)\b/i,
    edgeCases: {
      'invalid-input': {
        // "the scope it names" and "a freeze that names a region" say what something holds, and nobody types a name there; a "value"
        // is typed only where somebody enters or chooses it: "return the value to the gift card" is an amount of money
        when: /\b(input|enter|enters|type|types|form|field|submit|upload|import|paste|password|name(?!s (?:an?|the|no|one|both|its?|another)\b)(?<!\b(?:it|they) name(?=s?\b))|(?:choose|pick|select|change|set|give|provide)s? (?:(?:an?|the|its|their|another) )?(?:[\w-]+ )?values?|email (?:address|field))(?:es|s)?\b/i,
        // "IF it is saved without a start" is an empty field, and "the end is before its start" a wrong value; "apply the same
        // checks as for a pause asked for in the app": another requirement says what they are
        covered: /\b(invalid|malformed|wrong|incorrect|empty|blank|missing|too long|too short|exceeds?|format|valid(ate|ation)?|unknown|not found|match(?:es)? no|(?:does|do) not (?:match|exist|belong to (?:an?|any)\b)|the same (?:[\w-]+ (?:and|or) )?(?:checks|validations?|rules)|if (?:(?!\b(?:then|shall)\b).){0,200}?without (?:an?|any|its|their) (?!(?:[\w-]+ ){0,3}(?:permissions?|access|rights?|role)\b)[\w-]+|(?:is|are|lies|lie) (?:before|after|earlier than|later than) (?:its|their|the) (?:start|end|beginning))\b/i,
        suggestion: 'IF the <input> is empty or invalid THEN THE system SHALL <reject it with a message>',
      },
      failure: {
        // "the request" alone is what a person asks for
        when: /\b(save|saves|sync|send|sends|(?:http|web|network) requests?|api|server|network|download|upload|fetch|load|loads|connect|payment|email|notification|database|store|stores)\b/i,
        covered: /\b(fail(s|ed|ing|ures?)?|errors?|time-?outs?|times out|unavailable|unreachable|offline|retry|retries|lost|interrupted|cannot|can't|unable|(does|do|did) not (answer|respond|reply|arrive)|not (reachable|available|responding|delivered)|no (answer|response|reply|connection)|is down)\b/i,
        suggestion: 'IF the <operation> fails or times out THEN THE system SHALL <keep the data and show a retry option>',
      },
      'empty-state': {
        // a history that "stays" is kept, and nobody looks at it here
        // "records" a person looks through; "SHALL record a breach" and "records the time" show no collection, nor does "an item of the order"
        when: /\b(list|lists|search|results?|table|feed|history(?!\s+(?:stays?|remains?|unchanged|(?:is|are) kept)\b)|(?<!\b(?:work|line) )items|(?:the|all|no|of|these|those|matching|shows?|displays?) records|records(?!\s+(?:an?|the|that|this|each|every|its|their|it|them|when|how|which|whether)\b)|dashboard|inbox|catalog(ue)?)\b/i,
        covered: /\b(empty|no (results?|items?|records?|matches)|there (?:are|is) no|(?:contains?|holds?|has|have|had|finds?|found) no [\w-]+s|none|zero|nothing)\b/i,
        suggestion: 'WHEN there are no <items> THEN THE system SHALL show <an empty-state message>',
      },
      limits: {
        when: /\b(limit|limits|maximum|minimum|max|min|size|length|quota|up to|at most|at least|no more than)\b/i,
        // "refuse a third pause" is what happens past two; "under the same limits" are another requirement's
        covered: /\b(exceed(s|ed)?|over|above|below|more (?:often )?than|less (?:often )?than|greater than|fewer than|reach(es)?|at the limit|boundary|too (large|many|long)|(?:has|have) passed|elapse[sd]?|expire[sd]?|(?:refuse|reject|deny|decline|block)s? (?:(?:an?|any|every|the) (?:second|third|fourth|fifth|sixth|further|additional|another|extra|\d+(?:st|nd|rd|th))|further|additional|extra)|the same (?:[\w-]+ (?:and|or) )?limits)\b/i,
        suggestion: 'IF the <quantity> exceeds <limit> THEN THE system SHALL <response>',
      },
      permissions: {
        when: /\b(admin|administrator|role|roles|permission|permissions|owner|authori[sz]ed|signed[- ]in|logged[- ]in|(?<!\bbank )account|private(?! (?:and business|or business|customers?|subscribers?|contracts?|persons?|people|individuals?|households?)\b)|access)\b/i,
        covered: /\b(not (?:theirs|his|hers|their own|one's own)|(?:any(?:one|body)|some(?:one|body)|users?|persons?|people|members?|customers?) (?:other than|except|besides)|signed[- ]out|logged[- ]out|(?:belongs?|belonging) to (?:another|someone else|somebody else)|(?:another|someone else's|somebody else's) (?:user|person|customer|member)'s|unauthori[sz]ed|not (signed|logged) in|without (the |a |an |any )?(?:[\w-]+ ){0,3}?(permissions?|access|right|rights|role)|(does|do) not have (the |a |an |any )?(?:[\w-]+ ){0,3}?(permissions?|access|right|rights|role)|who (is|are) not|forbidden|denied|deny|not allowed|lacks?|anonymous|guest)\b/i,
        suggestion: 'IF a user without <permission> attempts <action> THEN THE system SHALL <deny it and explain why>',
      },
      concurrency: {
        when: /\b(concurrent(ly)?|simultaneous(ly)?|at the same time|multiple users|shared|collaborat\w*|real[- ]time|lock(s|ed)?)\b/i,
        covered: /\b(conflict(s|ing)?|concurrent(ly)?|simultaneous(ly)?|at the same time|merge|lock(s|ed)?|last write|overwrite)\b/i,
        suggestion: 'IF two users change the same <item> at the same time THEN THE system SHALL <resolve or report the conflict>',
      },
    },
    quantities: {
      units: [
        { read: 'ms|milliseconds?', unit: 'second', factor: 1 / 1000 },
        { read: 's|secs?|seconds?', unit: 'second' },
        { read: 'min|minutes?', unit: 'second', factor: 60 },
        { read: 'h|hours?', unit: 'second', factor: 3600 },
        { read: 'days?', unit: 'day' },
        { read: 'kb', unit: 'kb' },
        { read: 'mb', unit: 'mb' },
        { read: 'gb', unit: 'gb' },
        { read: 'characters?', unit: 'character' },
        { read: 'chars?', unit: 'characters' },
        { read: 'items?', unit: 'item' },
        { read: 'attempts?', unit: 'attempt' },
        { read: 'times', unit: 'time' },
        { read: 'retries', unit: 'retry' },
        { read: '%|percent', unit: 'percent' },
      ],
      thousands: ',',
      decimal: '.',
    },
    userStory: /^(?=(.*?\bas an?\b))\1(?=(.*?\bi want\b))\2.*?\bso that\b/i,
  },
};

const de: EarsLanguage = {
  name: 'Deutsch',
  englishName: 'German',
  keywords: {
    while: ['SOLANGE', 'WÄHREND'],
    when: ['WENN', 'SOBALD'],
    if: ['FALLS'],
    where: ['SOFERN'],
    then: ['DANN'],
    shall: ['MUSS', 'MÜSSEN', 'DARF', 'DÜRFEN'],
    shallNot: 'DARF NICHT',
    continues: 'MUSS WEITERHIN',
  },
  weakModals: ['sollte', 'sollten', 'soll', 'sollen', 'wird', 'werden', 'kann', 'können', 'könnte', 'könnten', 'würde', 'würden', 'möchte'],
  articles: ['der', 'die', 'das', 'ein', 'eine', 'jeder', 'jede', 'jedes', 'alle', 'dieser', 'diese', 'dieses', 'kein', 'keine', 'beide', 'mehrere'],
  headings: {
    document: { text: 'Anforderungsdokument', read: 'anforderungs(?:dokument|spezifikation)|anforderungen' },
    introduction: { text: 'Einleitung', read: 'einleitung|einführung|überblick' },
    terminology: { text: 'Begriffe', read: 'begriffe|begriffsbestimmungen|glossar|terminologie' },
    requirements: { text: 'Anforderungen', read: 'anforderungen' },
    requirement: { text: 'Anforderung', read: 'anforderung' },
    userStory: { text: 'User Story:', read: 'user[\\s-]+story|(?:be)?nutzergeschichte|anwendergeschichte' },
    criteria: { text: 'Akzeptanzkriterien', read: 'akzeptanzkriterien|abnahmekriterien' },
    behaviourRules: { text: 'Verhalten und Regeln', read: 'verhalten\\s+(?:und|&)\\s+regeln' },
    bugfixDocument: { text: 'Bugfix-Dokument', read: 'bugfix(?:-dokument|\\s+dokument)?|fehlerbericht' },
    current: { text: 'Aktuelles Verhalten', read: '(?:aktuelles|derzeitiges|bisheriges|beobachtetes)\\s+verhalten|ist-verhalten' },
    expected: { text: 'Erwartetes Verhalten', read: '(?:erwartetes|gewünschtes|richtiges)\\s+verhalten|soll-verhalten' },
    unchanged: { text: 'Unverändertes Verhalten', read: '(?:unverändertes|bestehendes)\\s+verhalten' },
    rootCause: { text: 'Ursache', read: '(?:grund)?ursache|ursachenanalyse' },
  },
  beforeColon: '',
  userStory: 'Als <Rolle> möchte ich <Fähigkeit>, damit <Nutzen>',
  requirementTitle: '<Titel der Anforderung>',
  parts: {
    trigger: '<Auslöser>',
    state: '<Zustand>',
    condition: '<unerwünschte Bedingung>',
    feature: '<Funktion enthalten ist>',
    system: '<das System>',
    response: '<Reaktion>',
  },
  patterns: {
    event: {
      template: 'WENN <Auslöser>, MUSS <das System> <Reaktion>',
      example: 'WENN der Benutzer das Anmeldeformular absendet, MUSS das System die E-Mail-Adresse und das Passwort prüfen',
    },
    unwanted: {
      template: 'FALLS <unerwünschte Bedingung>, DANN MUSS <das System> <Reaktion>',
      example: 'FALLS das Passwort dreimal falsch ist, DANN MUSS das System das Konto für 15 Minuten sperren',
    },
    state: {
      template: 'SOLANGE <Zustand>, MUSS <das System> <Reaktion>',
      example: 'SOLANGE eine Datei hochgeladen wird, MUSS das System den Fortschritt anzeigen',
    },
    optional: {
      template: 'SOFERN <Funktion enthalten ist>, MUSS <das System> <Reaktion>',
      example: 'SOFERN die Anmeldung in zwei Schritten aktiviert ist, MUSS das System nach einem Einmalcode fragen',
    },
    ubiquitous: {
      template: '<das System> MUSS <Reaktion>',
      example: 'Das System MUSS Passwörter nur als Hashwerte mit Salt speichern',
    },
    complex: {
      template: 'SOLANGE <Zustand>, WENN <Auslöser>, MUSS <das System> <Reaktion>',
      example: 'SOLANGE der Editor offline ist, WENN der Benutzer speichert, MUSS das System die Änderung für den Abgleich vormerken',
    },
  },
  stopWords:
    'der die das den dem des ein eine einen einem einer eines und oder in im an am auf für mit von vom zu zum zur bei ist sind wird werden wenn dann falls solange während sofern sobald muss müssen darf dürfen system benutzer nutzer es sie er sich dass als aus nach'.split(
      ' ',
    ),
  checks: {
    vague: {
      speed: word('schnell(?:e[rsnm]?|stens|stmöglich)?|zügig(?:e[rsnm]?)?|rasch(?:e[rsnm]?)?|sofort(?:ige[rsnm]?)?|umgehend(?:e[rsnm]?)?|unverzüglich(?:e[rsnm]?)?|langsam(?:e[rsnm]?)?|zeitnah(?:e[rsnm]?)?|performant(?:e[rsnm]?)?|in echtzeit|so (?:bald|schnell) wie möglich'),
      usability: word('(?:benutzer|anwender|nutzer)freundlich(?:e[rsnm]?)?|einfach(?:e[rsnm]?)?|leicht(?:e[rsnm]?)?|intuitiv(?:e[rsnm]?)?|nahtlos(?:e[rsnm]?)?|sauber(?:e[rsnm]?)?|schön(?:e[rsnm]?)?|modern(?:e[rsnm]?)?|übersichtlich(?:e[rsnm]?)?|gewohnt(?:e[rsnm]?)?|komfortab(?:el|le[rsnm]?)'),
      suitability: word('angemessen(?:e[rsnm]?)?|geeignet(?:e[rsnm]?)?|passend(?:e[rsnm]?)?|ausreichend(?:e[rsnm]?)?|vernünftig(?:e[rsnm]?)?|ordnungsgemäß(?:e[rsnm]?)?|korrekt(?:e[rsnm]?)?|richtig(?:e[rsnm]?)?|relevant(?:e[rsnm]?)?|(?:bei|nach) bedarf|(?:falls|wenn|soweit|sofern) (?:nötig|möglich|erforderlich|zutreffend|anwendbar)|gegebenenfalls|ggf\\.?'),
      quality: word('robust(?:e[rsnm]?)?|flexib(?:el|le[rsnm]?)|skalierbar(?:e[rsnm]?)?|effizient(?:e[rsnm]?)?|zuverlässig(?:e[rsnm]?)?|sicher(?:e[rsnm]?)?|optimal(?:e[rsnm]?)?|optimiert(?:e[rsnm]?)?|bestmöglich(?:e[rsnm]?)?|hochverfügbar(?:e[rsnm]?)?|verbessern|(?<!(?:fenster|dialog) )(?:minimieren|maximieren)'),
      amount: word('einige[rsnm]?|mehrere[rsnm]?|viele[rsnm]?|wenige[rsnm]?(?!\\s+als)|verschiedene[rsnm]?|zahlreiche[rsnm]?|die meisten|ungefähr|circa|ca\\.|(?:etwa|rund)(?=\\s\\d)|groß(?:e[rsnm]?)?|klein(?:e[rsnm]?)?|riesig(?:e[rsnm]?)?'),
      frequency: word('oft|häufig(?:e[rsnm]?)?(?! als)|üblicherweise|normalerweise|in der regel|meist(?:ens)?|typischerweise|manchmal|gelegentlich(?:e[rsnm]?)?|regelmäßig(?:e[rsnm]?)?|von zeit zu zeit|ab und zu|selten(?:e[rsnm]?)?|periodisch(?:e[rsnm]?)?'),
      comparison: word('(?:schneller|langsamer|besser|schlechter|einfacher|leichter|günstiger)(?:e[rsnm]?)?(?! als \\d)|(?:weniger|mehr)(?: [\\p{L}-]+){1,2} als (?:heute|bisher|vorher|(?:der|die|das) (?:alte|bisherige|heutige))'),
      absolute: word('niemals? (?:ausfallen|abstürzen|fehlschlagen)|zu jeder zeit|jederzeit|100 ?% (?:verfügbar|der zeit)'),
      // the verb stands last ("innerhalb von 5 annehmen"): a small word in -en, as a unit such as "Sekunden" has a capital
      unit: /(?<!\p{L})(?:(?:[Ii]nnerhalb von|[Bb]innen|[Nn]ach|[Ff]ür|[Aa]lle|[Ss]eit)\s+(?!(?:19|20)\d\d(?!\d))\d+(?:[.,]\d+)?(?=\s*(?:[;,]\s|[.;]?\s*$))|(?:[Ii]nnerhalb von|[Bb]innen|[Nn]ach)\s+(?!(?:19|20)\d\d(?!\d))\d+(?:[.,]\d+)?(?=\s+\p{Ll}+e[rl]?n\s*(?:[;,]\s|[.;]?\s*$)))/u,
      open: word('usw\\.?|etc\\.?|und so weiter|und/oder'),
      undecided: word('TBD|noch (?:zu klären|offen|festzulegen)|wird noch (?:geklärt|festgelegt)|\\?{2,}'),
      todo: /\b(TODO|FIXME)\b/,
      verb: word('unterstütz(?:t|en)|behandel(?:t|n)|verwalte[tn]|handhab(?:t|en)'),
    },
    pronoun: { response: /^(?:es|er|sie|ihn|ihm|ihnen|dies)(?![\p{L}\p{N}_-])/iu, subject: /^(?:es|er|sie|dies)(?![\p{L}\p{N}_-])/iu, objectFirst: true },
    compound: word('(?:anzeigen|senden|speichern|anlegen|löschen|aktualisieren|benachrichtigen|weiterleiten|protokollieren|zurückgeben|öffnen|schließen|starten|stoppen|sperren|drucken) (?:und|sowie)'),
    refusal: word('(?:ablehnen|zurückweisen|verweigern|sperren|behalten) (?:und|sowie)'),
    edgeCases: {
      'invalid-input': {
        when: stem('eingabe|eingeb|eingib|formular|(?<!um)feld|absende|hoch(?:lädt|lad|gelad)|upload|import|einfüg|e-mail-?(?:adresse|feld)|passwort|kennwort|name'),
        covered: stem('ungültig|fehlerhaft|falsch|leer|fehlt|fehlen|zu lang|zu kurz|überschreit|format|gültig|prüf|validier|unbekannt|nicht gefunden|nicht existier|existiert nicht|zu kein'),
        suggestion: 'FALLS <die Eingabe> leer oder ungültig ist, DANN MUSS das System <sie mit einer Meldung ablehnen>',
      },
      failure: {
        when: stem('speicher|synchronis|sende|anfrage|schnittstelle|server|netzwerk|herunterlad|hochlad|hochgelad|lädt|verbind|zahlung|e-mail|benachrichtig|datenbank|(?<![\\p{L}])api(?![\\p{L}])'),
        covered: stem('fehlschl|fehlgeschl|fehler(?!haft)|scheiter|zeitüberschreitung|timeout|nicht (?:erreichbar|verfügbar|möglich)|antwort(?:et|en)? nicht|nicht antwort|keine (?:antwort|verbindung)|offline|ausfall|ausgefallen|ausfällt|erneut|wiederhol|verloren'),
        suggestion: 'FALLS <der Vorgang> fehlschlägt oder zu lange dauert, DANN MUSS das System <die Daten behalten und einen neuen Versuch anbieten>',
      },
      'empty-state': {
        when: stem('liste|suche|ergebnis|tabelle|verlauf|eintr[aä]g|datens[aä]tz|übersicht|dashboard|posteingang|katalog'),
        covered: stem('leer|keine|nichts|null'),
        suggestion: 'WENN es keine <Einträge> gibt, MUSS das System <einen Hinweis> anzeigen',
      },
      limits: {
        when: stem('grenz|limit|maximal|höchstens|mindestens|minimal|größe|länge|kontingent|bis zu|nicht mehr als'),
        covered: stem('überschreit|überschritten|übersteig|unterschreit|unterschritten|mehr als|weniger als|(?:größer|kleiner|länger|kürzer|öfter|häufiger) als|erreicht|zu (?:groß|viele|lang)|abgelaufen|verstrichen|(?:zweite|dritte|vierte|fünfte|weitere|zusätzliche)[nrsm]? [^.;]{1,60}(?:ablehn|abweis|verweiger|zurückweis)|(?:dieselben|die gleichen) (?:[\\p{L}-]+ und )?grenz'),
        suggestion: 'FALLS <die Menge> <die Grenze> überschreitet, DANN MUSS das System <Reaktion>',
      },
      permissions: {
        when: stem('admin|rolle|berechtig|eigentümer|inhaber|angemeldet|(?<!bank)konto|privat|zugriff|zugang'),
        covered: stem('unberechtigt|unbefugt|nicht (?:angemeldet|berechtigt|befugt)|ohne (?:die |das )?(?:berechtigung|zugriff|zugang|recht|rolle|anmeldung)|kein(?:e|en)? (?:berechtigung|zugriff|zugang|recht|rolle)|verweiger|ablehn|abgelehnt|gast|anonym|verboten'),
        suggestion: 'FALLS ein Benutzer ohne <Berechtigung> <die Aktion> versucht, DANN MUSS das System <sie ablehnen und den Grund nennen>',
      },
      concurrency: {
        when: stem('gleichzeitig|zur gleichen zeit|mehrere (?:benutzer|personen)|gemeinsam|geteilt|zusammenarbeit|echtzeit'),
        covered: stem('konflikt|gleichzeitig|zur gleichen zeit|zusammenführ|überschreib|gesperrt'),
        suggestion: 'FALLS zwei Benutzer <denselben Eintrag> zur gleichen Zeit ändern, DANN MUSS das System <den Konflikt lösen oder melden>',
      },
    },
    quantities: {
      units: [
        ...LATIN_UNITS,
        { read: 'millisekunden?', unit: 'second', factor: 1 / 1000 },
        { read: 'sekunden?|sek\\.?', unit: 'second' },
        { read: 'minuten?|min\\.', unit: 'second', factor: 60 },
        { read: 'stunden?|std\\.?', unit: 'second', factor: 3600 },
        { read: 'tage?n?', unit: 'day' },
        { read: 'kb', unit: 'kb' },
        { read: 'mb', unit: 'mb' },
        { read: 'gb', unit: 'gb' },
        { read: 'zeichen', unit: 'character' },
        { read: 'eintr[aä]ge?n?|elemente?n?', unit: 'item' },
        { read: 'versuche?n?', unit: 'attempt' },
        { read: 'mal', unit: 'time' },
        { read: 'wiederholung(?:en)?', unit: 'retry' },
        { read: 'prozent', unit: 'percent' },
      ],
      thousands: '.',
      decimal: ',',
    },
    userStory: /^(?=(.*?(?<!\p{L})als(?!\p{L})))\1(?=(.*?(?:möchte|will)(?!\p{L})))\2.*?(?<!\p{L})(?:damit|sodass|so dass|um)(?!\p{L})/iu,
  },
};

const fr: EarsLanguage = {
  name: 'Français',
  englishName: 'French',
  keywords: {
    while: ['TANT QUE', "TANT QU'", 'PENDANT QUE', "PENDANT QU'"],
    when: ['QUAND', 'LORSQUE', "LORSQU'", 'DÈS QUE', "DÈS QU'"],
    if: ['SI', "S'"],
    where: ['LÀ OÙ'],
    then: ['ALORS'],
    shall: ['DOIT', 'DOIVENT'],
    shallNot: 'NE DOIT PAS',
    continues: 'DOIT CONTINUER',
  },
  weakModals: ['devrait', 'devraient', 'devra', 'devront', 'peut', 'peuvent', 'pourra', 'pourront', 'pourrait', 'pourraient', 'va', 'vont'],
  articles: ['le', 'la', 'les', "l'", 'un', 'une', 'chaque', 'ce', 'cet', 'cette', 'ces', 'tout', 'toute', 'tous', 'toutes', 'aucun', 'aucune', 'plusieurs'],
  headings: {
    document: { text: "Document d'exigences", read: "document\\s+d['’]exigences|exigences|sp[ée]cification\\s+des\\s+exigences" },
    introduction: { text: 'Introduction', read: "introduction|pr[ée]sentation|vue\\s+d['’]ensemble" },
    terminology: { text: 'Terminologie', read: 'terminologie|glossaire|d[ée]finitions' },
    requirements: { text: 'Exigences', read: 'exigences' },
    requirement: { text: 'Exigence', read: 'exigence' },
    userStory: { text: 'Récit utilisateur :', read: "r[ée]cit\\s+utilisateur|user\\s+story|histoire\\s+utilisateur|sc[ée]nario\\s+utilisateur" },
    criteria: { text: "Critères d'acceptation", read: "crit[èe]res\\s+d['’]acceptation" },
    behaviourRules: { text: 'Comportement et règles', read: 'comportements?\\s+(?:et|&)\\s+r[èe]gles' },
    bugfixDocument: { text: 'Document de correction', read: 'document\\s+de\\s+correction|correction|rapport\\s+de\\s+bug' },
    current: { text: 'Comportement actuel', read: 'comportement\\s+(?:actuel|observ[ée]|constat[ée])' },
    expected: { text: 'Comportement attendu', read: 'comportement\\s+(?:attendu|souhait[ée]|correct)' },
    unchanged: { text: 'Comportement inchangé', read: 'comportement\\s+(?:inchang[ée]|existant|pr[ée]serv[ée])' },
    rootCause: { text: 'Cause', read: 'cause(?:\\s+(?:racine|premi[èe]re|profonde))?|analyse\\s+de\\s+la\\s+cause' },
  },
  beforeColon: ' ',
  userStory: 'En tant que <rôle>, je veux <capacité>, afin de <bénéfice>',
  requirementTitle: "<titre de l'exigence>",
  parts: {
    trigger: '<déclencheur>',
    state: '<état>',
    condition: '<condition indésirable>',
    feature: '<la fonction est incluse>',
    system: '<le système>',
    response: '<réponse>',
  },
  patterns: {
    event: {
      template: 'QUAND <déclencheur>, <le système> DOIT <réponse>',
      example: "QUAND l'utilisateur envoie le formulaire de connexion, le système DOIT vérifier l'adresse e-mail et le mot de passe",
    },
    unwanted: {
      template: 'SI <condition indésirable>, ALORS <le système> DOIT <réponse>',
      example: 'SI le mot de passe est faux trois fois, ALORS le système DOIT bloquer le compte pendant 15 minutes',
    },
    state: {
      template: 'TANT QUE <état>, <le système> DOIT <réponse>',
      example: "TANT QU'un fichier est en cours d'envoi, le système DOIT afficher la progression",
    },
    optional: {
      template: 'LÀ OÙ <la fonction est incluse>, <le système> DOIT <réponse>',
      example: 'LÀ OÙ la connexion en deux étapes est activée, le système DOIT demander un code à usage unique',
    },
    ubiquitous: {
      template: '<le système> DOIT <réponse>',
      example: 'Le système DOIT conserver les mots de passe uniquement sous forme de hachages salés',
    },
    complex: {
      template: 'TANT QUE <état>, QUAND <déclencheur>, <le système> DOIT <réponse>',
      example: "TANT QUE l'éditeur est hors ligne, QUAND l'utilisateur enregistre, le système DOIT mettre la modification en attente de synchronisation",
    },
  },
  stopWords:
    "le la les l un une des de du d et ou en dans sur pour avec par au aux à est sont être quand lorsque lorsqu alors si tant que qu pendant là où doit doivent système utilisateur utilisateurs il elle ils elles ce cet cette ces se s son sa ses".split(
      ' ',
    ),
  checks: {
    vague: {
      speed: word("rapide(?:s|ment)?|vite|immédiat(?:e|s|es)?|immédiatement|instantané(?:e|s|es)?|instantanément|sans délai|dans les meilleurs délais|en temps réel|lente?s?|lentement|réactif|réactive|dès que possible|au plus vite"),
      usability: word("convivia(?:l|le|les|ux)|ergonomiques?|simple(?:s|ment)?|facile(?:s|ment)?|intuiti(?:f|fs|ve|ves|vement)|modernes?|fluides?|agréables?|propres?|habituel(?:le)?s?|l[’']habitude"),
      suitability: word("approprié(?:e|s|es)?|adéquat(?:e|s|es)?|adapté(?:e|s|es)?|raisonnables?|suffisant(?:e|s|es)?|suffisamment|convenables?|correct(?:e|s|es|ement)?|pertinent(?:e|s|es)?|si (?:nécessaire|besoin|possible|applicable)|au besoin|le cas échéant|autant que possible|dans la mesure du possible"),
      quality: word('robustes?|flexibles?|évoluti(?:f|fs|ve|ves)|efficaces?|efficacement|performant(?:e|s|es)?|fiables?|sécurisé(?:e|s|es)?|optima(?:l|le|les|ux)|optimisé(?:e|s|es)?|meilleur(?:e|s|es)?|hautement disponibles?|améliorer|(?:minimiser|maximiser)(?! la fenêtre)'),
      amount: word('quelques|plusieurs|environ|approximativement|à peu près|certaine?s|divers(?:es)?|nombreu(?:x|ses)|la plupart|beaucoup|peu de|grande?s?|petite?s?|énormes?'),
      frequency: word('souvent(?! que)|habituellement|normalement|généralement|en général|parfois|fréquemment|rarement|régulièrement|périodiquement|de temps en temps'),
      comparison: word('plus (?:rapides?|vite|lente?s?|faciles?|simples?)(?! que \\d)|mieux|(?:moins|plus) (?:de |d.)[\\p{L}-]+ (?:que |qu.)(?:aujourd.hui|avant|actuellement|(?:le |la |l.)ancien(?:ne)?)'),
      absolute: word('ne (?:doit )?jamais (?:tomber en panne|échouer)|à tout moment|en permanence|100 ?% (?:du temps|disponible)'),
      unit: /(?<!\p{L})(?:en moins de|dans les|après|pendant|sous|toutes les|tous les|depuis)\s+(?!(?:19|20)\d\d(?!\d))\d+(?:[.,]\d+)?(?=\s*(?:[;,]\s|[.;]?\s*$))/iu,
      open: word('etc\\.?|et ainsi de suite|et/ou'),
      undecided: word('TBD|à (?:définir|préciser|confirmer|déterminer)|\\?{2,}'),
      todo: /\b(TODO|FIXME)\b/,
      verb: word('gèrent?|gérer|prend en charge|prennent en charge|prendre en charge|supportent?|supporter'),
    },
    pronoun: { response: /^(?:cela|ceci|ça)(?![\p{L}\p{N}_-])/iu, subject: /^(?:il|elle|ils|elles|cela|ceci|ça)(?![\p{L}\p{N}_-])/iu, objectFirst: false },
    compound: word('(?:et|puis) (?:afficher|envoyer|enregistrer|créer|supprimer|mettre à jour|notifier|rediriger|journaliser|renvoyer|ouvrir|fermer|démarrer|arrêter|bloquer|imprimer)'),
    refusal: /^(?:refuser|rejeter|bloquer|garder|conserver|laisser)(?![\p{L}\p{N}_-]).*?(?<![\p{L}\p{N}_-])et (?:afficher|renvoyer|notifier)(?![\p{L}\p{N}_-])/iu,
    edgeCases: {
      'invalid-input': {
        when: word("saisi(?:e|s|es|r|t|ssent)?|formulaires?|champs?|soumet(?:tre|tent)?|téléverse(?:r|nt)?|import(?:e|er|ent)?|coll(?:e|er)|adresses? (?:e-mail|de courriel)|mots? de passe|noms?|valeurs?"),
        covered: word("invalides?|erronée?s?|fau(?:x|sses?)|incorrecte?s?|vides?|manquante?s?|manque|trop (?:longue?|courte?)s?|dépasse(?:nt)?|formats?|valid(?:e|er|ation)|vérifi(?:e|er|ent)|inconnue?s?|introuvables?|ne correspond(?:ent)?|n['’]existe(?:nt)? pas"),
        suggestion: 'SI <la saisie> est vide ou invalide, ALORS le système DOIT <la refuser avec un message>',
      },
      failure: {
        when: word("enregistre(?:r|nt)?|synchronis(?:e|er|ation)|envo(?:ie|ient|yer|i)|requêtes?|api|serveurs?|réseaux?|télécharge(?:r|nt|ment)?|charge(?:r|nt)?|connecte(?:r|nt)?|paiements?|e-mails?|courriels?|notifications?|bases? de données"),
        covered: word("échou(?:e|ent|er|é)|échecs?|erreurs?|délai dépassé|expir(?:e|é|ation)|indisponibles?|injoignables?|hors ligne|réessa(?:ie|yer)|nouvel essai|perdue?s?|impossible|ne peu(?:t|vent) pas|ne répond(?:ent)? pas|(?:pas de|aucune) (?:réponse|connexion)"),
        suggestion: "SI <l'opération> échoue ou dure trop longtemps, ALORS le système DOIT <garder les données et proposer un nouvel essai>",
      },
      'empty-state': {
        when: word("listes?|recherches?|recherche(?:r|nt)|résultats?|tableaux?|historiques?|éléments?|enregistrements?|tableaux? de bord|boîtes? de réception|catalogues?"),
        covered: word("vides?|aucune?|zéro|rien"),
        suggestion: "QUAND il n'y a aucun <élément>, le système DOIT afficher <un message>",
      },
      limits: {
        when: word("limites?|maximums?|minimums?|maximale?s?|minimale?s?|tailles?|longueurs?|quotas?|jusqu['’]à|au plus|au moins|pas plus de"),
        covered: word("dépass(?:e|ent|er|é|ée)|excède(?:nt)?|plus (?:de|grande?|longue?) que|plus souvent que|plus de|moins de|supérieure?s? à|inférieure?s? à|attein(?:t|te|dre)|trop (?:grande?s?|longs?|longues?|nombreux|de)|écoulée?s?|expirée?s?|(?:refuse|rejette|refuser|rejeter) (?:une?|toute?) (?:deuxième|troisième|quatrième|cinquième|autre|nouvelle?)|les mêmes (?:[\\p{L}-]+ et )?limites"),
        suggestion: 'SI <la quantité> dépasse <la limite>, ALORS le système DOIT <réponse>',
      },
      permissions: {
        when: word("admin(?:istrateur|istratrice)?s?|rôles?|autorisations?|droits?|propriétaires?|connectée?s?|comptes?(?! bancaires?)|privée?s?|accès"),
        covered: word("non autorisée?s?|non connectée?s?|sans (?:l['’]|le )?(?:autorisation|accès|droit|rôle|être connectée?)|interdite?s?|refus(?:e|er|é|ée)|invitée?s?|anonymes?|n['’]a pas (?:le (?:droit|rôle)|l['’]autorisation|accès)"),
        suggestion: "SI un utilisateur sans <autorisation> tente <l'action>, ALORS le système DOIT <la refuser et dire pourquoi>",
      },
      concurrency: {
        when: word("simultané(?:e|s|es|ment)|en même temps|plusieurs (?:utilisateurs|personnes)|partagée?s?|collabor(?:e|er|ation|atif|ative)|temps réel"),
        covered: word("conflits?|simultané(?:e|s|es|ment)|en même temps|fusionn(?:e|er)|verrouill(?:e|er|é|ée)|écras(?:e|er|é|ée)"),
        suggestion: 'SI deux utilisateurs modifient <le même élément> en même temps, ALORS le système DOIT <résoudre ou signaler le conflit>',
      },
    },
    quantities: {
      units: [
        ...LATIN_UNITS,
        { read: 'millisecondes?', unit: 'second', factor: 1 / 1000 },
        { read: 'secondes?', unit: 'second' },
        { read: 'minutes?', unit: 'second', factor: 60 },
        { read: 'heures?', unit: 'second', factor: 3600 },
        { read: 'jours?', unit: 'day' },
        { read: 'ko|kb', unit: 'kb' },
        { read: 'mo|mb', unit: 'mb' },
        { read: 'go|gb', unit: 'gb' },
        { read: 'caractères?', unit: 'character' },
        { read: 'éléments?', unit: 'item' },
        { read: 'tentatives?|essais?', unit: 'attempt' },
        { read: 'fois', unit: 'time' },
        { read: 'pour cent', unit: 'percent' },
      ],
      thousands: ' \u00a0\u202f',
      decimal: ',',
    },
    userStory: /^(?=(.*?en\s+tant\s+qu))\1(?=(.*?(?<!\p{L})je\s+(?:veux|souhaite|voudrais|peux)))\2.*?(?<!\p{L})(?:afin\s+(?:de|d|que|qu)|pour|de\s+sorte\s+que)(?!\p{L})/iu,
  },
};

export const EARS_LANGUAGES: Readonly<Record<SpecLanguage, EarsLanguage>> = { en, de, fr };

/** The checks a language has no words for yet, in a fixed order. */
export function unavailableChecks(language: SpecLanguage | EarsLanguage): LanguageCheck[] {
  const entry = typeof language === 'string' ? EARS_LANGUAGES[language] : language;
  return LANGUAGE_CHECKS.filter((check) => entry.checks[check] === undefined);
}

/** "3 checks are not available for French yet: …", or null when a language has them all. */
export function unavailableChecksNote(language: SpecLanguage | EarsLanguage): string | null {
  const entry = typeof language === 'string' ? EARS_LANGUAGES[language] : language;
  const missing = unavailableChecks(entry);
  if (missing.length === 0) return null;
  const count = missing.length === 1 ? '1 check is' : `${missing.length} checks are`;
  return `${count} not available for ${entry.englishName} yet: ${missing.map((check) => LANGUAGE_CHECK_NAMES[check]).join('; ')}.`;
}

// ---------------------------------------------------------------------------
// Reading headings and words
// ---------------------------------------------------------------------------

/** Characters that show nothing and may sit inside a word: soft hyphen, zero-width space, word joiner, byte-order mark. */
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]/g;

/** A text as its words are read: composed letters (`Ü` as one), no invisible characters, one space between words. */
export function plainWords(text: string): string {
  return text.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

const TRANSLATED = SPEC_LANGUAGES.filter((language): language is TranslatedLanguage => language !== 'en');

/** The words of a heading in German and French, as a regular expression source (English has its own in each reader). */
export function translatedHeadingSource(id: SpecHeadingId): string {
  return TRANSLATED.map((language) => EARS_LANGUAGES[language].headings[id].read).join('|');
}

const starts = new Map<SpecHeadingId, RegExp>();

/** Whether a heading's text starts with the words of `id` in German or French. English is read by each reader itself. */
export function isTranslatedHeading(id: SpecHeadingId, text: string): boolean {
  let read = starts.get(id);
  if (!read) starts.set(id, (read = new RegExp(`^(?:${translatedHeadingSource(id)})${END}`, 'iu')));
  return read.test(plainWords(text));
}

const NUMBERED_REQUIREMENT = new RegExp(`^(?:${translatedHeadingSource('requirement')})\\s+(\\S.*)$`, 'iu');

/**
 * A heading `Anforderung 3: Titel` or `Exigence REQ-CHK-003 : titre` as the English heading it stands for, so each
 * reader keeps its one rule for numbers and IDs; any other text as it is.
 */
export function englishRequirementHeading(text: string): string {
  if (!/\d/.test(text)) return text;
  const m = NUMBERED_REQUIREMENT.exec(plainWords(text));
  return m && /^(?:\d|REQ-)/i.test(m[1]!) ? `Requirement ${m[1]}` : text;
}

const STORY = new RegExp(`^\\s*(?:[-*]\\s*)?(?:\\*\\*|__)?(?:${translatedHeadingSource('userStory')})\\s*(?::\\s*)?(?:(?:\\*\\*|__)\\s*)?(?::\\s*)?(?!\\s)(.*)$`, 'iu');

/** The text after a German or French user story's label (`**Récit utilisateur :** En tant que …`), or null. */
export function translatedUserStory(line: string): string | null {
  // (read for every line of a document)
  if (!/story|geschichte|utilisateur/i.test(line)) return null;
  const m = STORY.exec(plainWords(line));
  return m ? m[1]!.replace(/(?:\*\*|__)$/, '').trim() : null;
}

const CRITERIA_LABEL = new RegExp(`^\\s*(?:\\*\\*|__)(?:${translatedHeadingSource('criteria')})\\s*:?(?:\\*\\*|__)\\s*(?::\\s*)?$`, 'iu');

/** A line that is only a German or French label of the acceptance criteria (`**Akzeptanzkriterien:**`). */
export function isTranslatedCriteriaLabel(line: string): boolean {
  return /^\s*(?:\*\*|__)/.test(line) && CRITERIA_LABEL.test(plainWords(line));
}

/** `Requirement 4: Title`, `Anforderung 4: Titel`, `Exigence 4 : titre`; `heading` is the number or the stable ID. */
export function labelled(language: SpecLanguage, label: string, title: string): string {
  return `${label}${EARS_LANGUAGES[language].beforeColon}: ${title}`;
}

// ---------------------------------------------------------------------------
// Which language a text is in
// ---------------------------------------------------------------------------

const SHALL: Readonly<Record<SpecLanguage, RegExp>> = {
  en: /\bshall\b/i,
  de: new RegExp(`${START}(?:mu(?:ss|ß)|müssen|darf|dürfen)${END}`, 'iu'),
  fr: new RegExp(`${START}(?:doit|doivent)${END}`, 'iu'),
};
const SHALL_IN_CAPITALS: Readonly<Record<SpecLanguage, RegExp>> = {
  en: /\bSHALL\b/,
  de: new RegExp(`${START}(?:MU(?:SS|ẞ|ß)|MÜSSEN|DARF|DÜRFEN)${END}`, 'u'),
  fr: new RegExp(`${START}(?:DOIT|DOIVENT)${END}`, 'u'),
};

/** The language a criterion is written in, by its SHALL (in capitals first), or null when it has none. */
export function criterionLanguage(text: string): SpecLanguage | null {
  if (SHALL_IN_CAPITALS.en.test(text)) return 'en';
  const plain = plainWords(text);
  return SPEC_LANGUAGES.find((language) => SHALL_IN_CAPITALS[language].test(plain)) ?? SPEC_LANGUAGES.find((language) => SHALL[language].test(plain)) ?? null;
}

/** Common words only one of the languages has, to tell a text without any SHALL. */
const COMMON: Readonly<Record<SpecLanguage, RegExp>> = {
  en: /(?<!\p{L})(?:the|and|of|to|with|that|should|must|when|is|are|for)(?!\p{L})/giu,
  de: /(?<!\p{L})(?:der|die|das|und|ist|ein|eine|nicht|mit|wenn|sollte|soll|wird|werden|kann|für|von)(?!\p{L})/giu,
  fr: /(?<!\p{L})(?:le|la|les|des|une|et|est|dans|pour|avec|quand|devrait|peut|système|du)(?!\p{L})/giu,
};

/** The language of plain sentences: the one with the most of its common words, twice as many as the next; else null. */
export function proseLanguage(text: string): SpecLanguage | null {
  const plain = plainWords(text.slice(0, 20_000));
  const counts = SPEC_LANGUAGES.map((language) => ({ language, count: plain.match(COMMON[language])?.length ?? 0 })).sort((a, b) => b.count - a.count);
  const [first, second] = counts;
  return first!.count >= 2 && first!.count >= second!.count * 2 ? first!.language : null;
}

/** `de`, `de-AT`, `German` or `Deutsch` as a language, or null. */
export function specLanguageOf(value: string): SpecLanguage | null {
  const text = plainWords(value).toLowerCase();
  const code = text.split(/[-_]/)[0]!;
  if (isSpecLanguage(code)) return code;
  return SPEC_LANGUAGES.find((language) => [EARS_LANGUAGES[language].name, EARS_LANGUAGES[language].englishName].some((name) => name.toLowerCase() === text)) ?? null;
}

const LANGUAGE_LINE = /^language[ \t]*:[ \t]*(?![ \t])(?:"([^"]*)"|'([^']*)'|(|[^#]*[^# \t]))[ \t]*(?:#.*)?$/i;
const FRONT_MATTER_FENCE = /^---[ \t]*$/;
/**
 * The front matter a requirements document or a bug report starts with, so that every reader of the file (the export,
 * the desktop app, a coding agent) knows its language. English needs none: a document without one is as it always was.
 */
export function languageFrontMatter(language: SpecLanguage): string {
  return language === DEFAULT_SPEC_LANGUAGE ? '' : `---\nlanguage: ${language}\n---\n\n`;
}

/** What stands for the system where a sentence has no name for it: `system`, `das System`, `le système`. */
export function systemWord(language: SpecLanguage): string {
  return EARS_LANGUAGES[language].parts.system.slice(1, -1);
}

/** The lines of front matter looked at for a language. */
const FRONT_MATTER_LINES = 200;

export interface WrittenLanguage {
  /** As written. */
  value: string;
  /** 1-based. */
  line: number;
  /** The 1-based line that closes the front matter: the document's text starts after it. */
  endLine: number;
}

/**
 * The `language` the front matter of a requirements document or a bug report gives, or null without one. Only front
 * matter that has this key counts as front matter there: a document that starts with a rule and text is as it was.
 */
export function writtenLanguage(markdown: string): WrittenLanguage | null {
  const text = markdown.startsWith('\ufeff') ? markdown.slice(1) : markdown;
  if (!text.startsWith('---')) return null;
  let from = 0;
  let found: Omit<WrittenLanguage, 'endLine'> | null = null;
  for (let line = 1; line <= FRONT_MATTER_LINES && from <= text.length; line++) {
    const next = text.indexOf('\n', from);
    const end = next === -1 ? text.length : next;
    const content = text.slice(from, end).replace(/\r$/, '');
    if (line === 1 && !FRONT_MATTER_FENCE.test(content)) return null;
    // front matter without its closing line is a rule and text
    if (line > 1 && FRONT_MATTER_FENCE.test(content)) return found && { ...found, endLine: line };
    const m: RegExpExecArray | null = line > 1 && !found ? LANGUAGE_LINE.exec(content) : null;
    if (m) found = { value: (m[1] ?? m[2] ?? m[3] ?? '').trim(), line };
    if (next === -1) return null;
    from = next + 1;
  }
  return null;
}

/** The text of a document's front matter (without its fences; '' for none) that says `language`, its other lines kept. */
export function frontMatterWithLanguage(frontMatter: string, language: SpecLanguage): string {
  const lines = frontMatter === '' ? [] : frontMatter.split('\n');
  const at = lines.findIndex((line) => LANGUAGE_LINE.test(line.replace(/\r$/, '')));
  if (at === -1) return [`language: ${language}`, ...lines].join('\n');
  lines[at] = `language: ${language}`;
  return lines.join('\n');
}

/** The criteria of one place that are written in another language than their document. */
export interface MixedLanguage {
  written: SpecLanguage;
  criteria: Array<{ id: string; line: number }>;
}

/** The other languages among `criteria` (with their lines), one entry each, in the order they appear. */
export function mixedLanguages(criteria: ReadonlyArray<{ id: string; text: string; line: number }>, language: SpecLanguage): MixedLanguage[] {
  const others = new Map<SpecLanguage, MixedLanguage>();
  for (const { id, text, line } of criteria) {
    const written = criterionLanguage(text);
    if (!written || written === language) continue;
    const entry = others.get(written);
    if (entry) entry.criteria.push({ id, line });
    else others.set(written, { written, criteria: [{ id, line }] });
  }
  return [...others.values()];
}

/** "Requirement 2 has criteria in English on lines 12 and 14; this document is in German." `lines` are 1-based. */
export function mixedLanguageMessage(where: string, written: SpecLanguage, lines: readonly number[], language: SpecLanguage): string {
  const on = lines.length === 1 ? `line ${lines[0]}` : `lines ${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]}`;
  return `${where} has criteria in ${EARS_LANGUAGES[written].englishName} on ${on}; this document is in ${EARS_LANGUAGES[language].englishName}.`;
}

/** Where a document's language comes from. */
export type LanguageSource = 'document' | 'text' | 'project' | 'default';

export interface DocumentLanguage {
  language: SpecLanguage;
  source: LanguageSource;
}

/** The language of a document's own headings (`#### Akzeptanzkriterien`, `## Comportement attendu`), or null. */
function headingLanguage(markdown: string): SpecLanguage | null {
  return SPEC_LANGUAGES.find((language) => CRITERIA_HEADINGS[language].test(markdown)) ?? null;
}
const CRITERIA_HEADINGS = Object.fromEntries(
  SPEC_LANGUAGES.map((language) => {
    const { criteria, expected } = EARS_LANGUAGES[language].headings;
    return [language, new RegExp(`^ {0,3}#{1,6}[ \\t]+(?:${criteria.read}|${expected.read})${END}`, 'imu')];
  }),
) as Record<SpecLanguage, RegExp>;

/**
 * The language a requirements document or a bug report is read in: what its front matter says, else the language most
 * of its criteria are written in (on a tie the project's, else its headings'), else the one its
 * sentences are in, else the project's, else English. So a document written before the project's setting changed
 * keeps its language, and one that says another language wins over the project.
 */
export function documentLanguage(markdown: string, criteria: readonly string[], project?: SpecLanguage | null): DocumentLanguage {
  const written = writtenLanguage(markdown);
  const own = written ? specLanguageOf(written.value) : null;
  if (own) return { language: own, source: 'document' };
  const votes = new Map<SpecLanguage, number>();
  for (const text of criteria) {
    const language = criterionLanguage(text);
    if (language) votes.set(language, (votes.get(language) ?? 0) + 1);
  }
  const most = Math.max(0, ...votes.values());
  if (most > 0) {
    const first = SPEC_LANGUAGES.filter((language) => votes.get(language) === most);
    const headings = first.length > 1 && !(project && first.includes(project)) ? headingLanguage(markdown) : null;
    return { language: project && first.includes(project) ? project : headings && first.includes(headings) ? headings : first[0]!, source: 'text' };
  }
  const prose = criteria.length > 0 ? proseLanguage(criteria.join('\n')) : null;
  if (prose) return { language: prose, source: 'text' };
  return project ? { language: project, source: 'project' } : { language: DEFAULT_SPEC_LANGUAGE, source: 'default' };
}
