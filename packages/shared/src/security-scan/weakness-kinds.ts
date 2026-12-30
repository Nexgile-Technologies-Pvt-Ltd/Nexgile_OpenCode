/**
 * What kind of weakness a finding is (SCN-1). Every source has names of its own for the same thing ("sql-injection",
 * `javascript:S3649`, CWE-89), and one finding from two sources has to be one entry. So each finding gets one of these
 * kinds, by its CWE numbers (https://cwe.mitre.org/data/definitions/699.html) or, when a source gives none, by the words
 * of its rule. Two numbers of one kind are close enough that two scanners mean the same place by them.
 *
 * Pure: the platform and the runner both use it. A new kind needs its name in `en.json` (`web.security.kind.<id>`).
 */

export const WEAKNESS_KINDS = {
  sql_injection: [89, 564, 943],
  command_injection: [74, 77, 78, 88],
  code_injection: [94, 95, 96, 98, 917, 1336],
  cross_site_scripting: [79, 80, 81, 83, 84, 86, 87, 116, 1004],
  path_traversal: [22, 23, 24, 35, 36, 59, 73],
  request_forgery: [441, 918],
  cross_site_request: [352, 1275],
  missing_access_check: [284, 285, 425, 566, 639, 862, 863, 1220],
  weak_sign_in: [287, 288, 290, 294, 304, 306, 307, 308, 384, 521, 613, 620, 640, 1390, 1391],
  secret_in_code: [256, 257, 259, 260, 321, 522, 540, 547, 798],
  data_exposed: [200, 201, 203, 209, 215, 312, 313, 359, 497, 532, 538, 548, 598],
  weak_cryptography: [261, 323, 325, 326, 327, 328, 329, 330, 331, 335, 338, 340, 347, 759, 760, 780, 916, 1240],
  insecure_connection: [295, 296, 297, 298, 299, 311, 319, 614, 757],
  unsafe_deserialization: [502],
  xml_entities: [91, 611, 643, 776, 827],
  open_redirect: [601],
  unsafe_upload: [434],
  prototype_pollution: [915, 1321],
  memory_safety: [119, 120, 121, 122, 124, 125, 126, 127, 134, 131, 170, 190, 191, 401, 415, 416, 476, 680, 787, 788, 805, 822, 823, 824],
  race_condition: [362, 364, 366, 367, 662, 667],
  resource_exhaustion: [400, 409, 674, 730, 769, 770, 772, 834, 835, 1333],
  insecure_setting: [16, 250, 266, 269, 276, 346, 489, 668, 693, 732, 942, 1021, 1188],
  vulnerable_dependency: [937, 1035, 1104, 1395],
  malicious_package: [494, 506, 507, 829, 830, 1357],
  input_not_checked: [20, 113, 117, 129, 444, 697, 704, 843, 1284, 1286, 1287],
  other: [],
} as const satisfies Record<string, readonly number[]>;

export type WeaknessKind = keyof typeof WEAKNESS_KINDS;

export const WEAKNESS_KIND_IDS = Object.keys(WEAKNESS_KINDS) as WeaknessKind[];

const KIND_OF_CWE: ReadonlyMap<number, WeaknessKind> = new Map(
  WEAKNESS_KIND_IDS.flatMap(kind => WEAKNESS_KINDS[kind].map(cwe => [cwe, kind] as const)),
);

/** The words by which the rule of a source says its kind when it names no CWE. The first that fits counts, so the narrow ones come first. */
const WORDS: ReadonlyArray<readonly [WeaknessKind, RegExp]> = [
  ['sql_injection', /\b(?:no)?sql\b.*\b(?:inject|concat|interpolat|format)|\b(?:no)?sql-?i\b|\bsqli\b/],
  ['cross_site_scripting', /\bxss\b|cross.?site.?script|inner ?html|html.?inject|dangerously ?set/],
  ['cross_site_request', /\bcsrf\b|\bxsrf\b|cross.?site.?request/],
  ['request_forgery', /\bssrf\b|request.?forgery/],
  ['command_injection', /(?:command|shell|os).?inject|child.?process|shell ?true/],
  ['prototype_pollution', /prototype.?pollut|mass.?assign/],
  ['code_injection', /code.?inject|template.?inject|\bssti\b|\beval\b/],
  ['path_traversal', /path.?travers|directory.?travers|zip.?slip|\blfi\b/],
  ['unsafe_deserialization', /deserial|unpickl|\bpickle\b/],
  ['xml_entities', /\bxxe\b|external.?entit|xpath/],
  ['open_redirect', /open.?redirect|unvalidated.?redirect/],
  ['secret_in_code', /hard.?coded|(?:secret|credential|password|api.?key|private.?key|access.?key|token)s? .*(?:in|leak|expos|detect|found|code)|\bgitleaks\b/],
  ['insecure_connection', /\btls\b|\bssl\b|certificate|clear.?text|insecure.?(?:transport|connection|cookie)/],
  ['weak_cryptography', /\bmd5\b|\bsha-?1\b|weak.?(?:hash|crypto|cipher|random)|insecure.?random|\bdes\b.*cipher|\becb\b/],
  ['missing_access_check', /\bidor\b|(?:missing|broken|improper).?(?:access|authori[sz]ation|function.?level)|direct.?object/],
  ['weak_sign_in', /(?:missing|broken|improper|weak).?authentication|session.?fixation|brute.?force/],
  ['unsafe_upload', /(?:unrestricted|unsafe|arbitrary).?(?:file.?)?upload/],
  ['resource_exhaustion', /\bredos\b|denial.?of.?service|catastrophic.?backtrack|resource.?exhaust/],
  ['malicious_package', /malicious.?(?:package|code)|typo.?squat|install.?script/],
  ['vulnerable_dependency', /(?:vulnerable|outdated).?(?:dependency|component|package|librar)/],
  ['race_condition', /race.?condition|\btoctou\b/],
  ['memory_safety', /buffer.?over|use.?after.?free|out.?of.?bounds|null.?(?:pointer|dereference)|integer.?overflow/],
  ['data_exposed', /information.?(?:expos|disclos|leak)|stack.?trace|sensitive.?data/],
  ['insecure_setting', /misconfig|\bcors\b|debug.?(?:mode|enabled)|permissive|excessive.?permission/],
];

/** The kind that the CWE numbers of a finding say, or null when none of them is known here. */
export function kindOfCwe(cwe: readonly number[] | undefined): WeaknessKind | null {
  for (const number of cwe ?? []) {
    const kind = KIND_OF_CWE.get(number);
    if (kind) return kind;
  }
  return null;
}

/** The kind of a finding by its CWE numbers, then by the words of its rule and its title; `other` when neither says it. */
export function weaknessKind(finding: { cwe?: readonly number[]; rule?: string; title?: string }): WeaknessKind {
  const byNumber = kindOfCwe(finding.cwe);
  if (byNumber) return byNumber;
  for (const text of [finding.rule, finding.title]) {
    if (!text) continue;
    // `hardcodedPassword`, `sql_injection` and `sql-injection` read alike
    const words = text.slice(0, 500).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_./:-]+/g, ' ').toLowerCase();
    const hit = WORDS.find(([, pattern]) => pattern.test(words));
    if (hit) return hit[0];
  }
  return 'other';
}

/** The numbers in `CWE-89`, `cwe-089`, `external/cwe/cwe-89` or `CWE89: Improper …`, each once, in the order they stand. */
export function cweNumbers(texts: readonly string[]): number[] {
  const found = new Set<number>();
  for (const text of texts) for (const match of text.matchAll(/\bcwe[-_ ]?0*([1-9]\d{0,4})\b/gi)) found.add(Number(match[1]));
  return [...found];
}
