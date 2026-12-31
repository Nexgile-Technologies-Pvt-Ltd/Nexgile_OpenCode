/**
 * What the search for weaknesses looks for (SCN-2), as an agent reads it: the kinds of the list of findings (`WEAKNESS_KINDS`) that somebody sees by reading
 * code, and what each language brings of its own. Packages with known weaknesses are looked up by a program elsewhere (SCN-4).
 */
import type { WeaknessKind } from '@nexgile/shared/security-scan/weakness-kinds'
import { type SurveyLanguage, surveyLanguageOf } from '@nexgile/shared/security-scan/survey'

const WHAT = {
  weak_sign_in: 'a sign-in that somebody gets around: a token whose signature or end is not checked, a comparison that lets an empty or wrong value through, passwords that can be tried without end, a session or reset link that can be guessed or used again',
  missing_access_check: 'something is done or shown without asking whether this person may: no check of the role, or the thing asked for belongs to somebody else (its number comes from the request and is not held against the owner)',
  sql_injection: 'a value from outside becomes part of a statement for a database (SQL, a filter of a document database)',
  command_injection: 'a value from outside becomes part of a command, or an argument that the program takes for an option',
  code_injection: 'a value from outside is run as code, or is the text of a template that is filled in on the server',
  cross_site_scripting: 'a value from outside is written into a page without being escaped for that place',
  path_traversal: 'a name from outside says which file is read, written, sent or unpacked, and `../` or an absolute path leads out of the folder',
  unsafe_upload: 'an uploaded file is kept where it can be opened or run, or its name and kind are believed',
  request_forgery: 'the program calls an address that comes from outside, and so reaches what only it can reach',
  open_redirect: 'a person is sent on to an address that comes from outside',
  cross_site_request: 'another page can make the browser of a signed-in person change something here (cookies, and nothing that proves where the request came from)',
  unsafe_deserialization: 'data from outside is turned into objects by something that can run code while it does so',
  xml_entities: 'XML from outside is read with entities on, or a value from outside becomes part of an XPath',
  prototype_pollution: 'fields from outside are copied into an object without a list of the allowed ones, so that somebody sets a role, a price or `__proto__`',
  secret_in_code: 'a password, key or token that works stands in the code or in a settings file of the repository',
  data_exposed: 'an answer, a page, a log or an error gives away what the asker must not see',
  weak_cryptography: 'a password kept with a fast hash, a key or token made with a random number that can be guessed, an old cipher or a fixed start value, a signature compared in a way that gives it away',
  insecure_connection: 'a certificate is not checked, or a secret goes over the line in clear text',
  race_condition: 'two requests at the same moment, or two copies of the program, get through a check that only one may pass: a balance, a voucher, a limit that is kept in the memory of one copy, a file that is checked and then opened',
  resource_exhaustion: 'one request from outside keeps the program busy for long or fills its memory: an expression that never ends, a size or count that nobody limits, an archive that unpacks without end',
  input_not_checked: 'a value from outside is believed and does harm in the rules of the business: a negative amount, a price from the browser, a step that is left out',
  insecure_setting: 'a setting that opens the program: every origin allowed together with cookies, debug pages in production, a secret with a well-known default',
} as const satisfies Partial<Record<WeaknessKind, string>>

export const SEARCHED_KINDS: ReadonlyArray<{ id: WeaknessKind; what: string }> = (Object.keys(WHAT) as Array<keyof typeof WHAT>).map((id) => ({ id, what: WHAT[id] }))

const HINTS: Readonly<Record<SurveyLanguage, readonly string[]>> = {
  typescript: [
    'TypeScript and JavaScript: the types say nothing about what comes in; `req.query.x` can be a list or an object, and `==` changes types. `Object.assign`, a spread or a merge of `req.body` into a record sets fields that nobody meant.',
    'An error that is thrown in an async handler without a catch can skip the check behind it. `path.join(dir, name)` does not keep `name` inside `dir`.',
  ],
  python: [
    'Python: an f-string, `%` or `.format` that builds a statement or a command; `shell=True`; `yaml.load` without a safe loader, `pickle`, `eval`; `os.path.join(dir, name)` drops `dir` when `name` begins with `/`; `render_template_string` and `|safe`, `Markup`.',
    'Decorators: a route without the decorator that its neighbours have, or with the two in the wrong order, is open. `assert` is gone when Python runs with `-O`.',
  ],
  java: [
    'Java and Kotlin: a statement put together with `+` or `String.format` also inside a `PreparedStatement` or an `@Query`; `ObjectInputStream`, `XMLDecoder`, `XStream`, a polymorphic Jackson type; an XML parser without the features that switch entities off; `new File(dir, name)`; expressions of the framework (SpEL, OGNL) made from input.',
    'Rules of the security filter are read from the top: a wide `permitAll` before a narrow rule opens it. A rule on `/admin` does not always hold for `/admin/`. Binding a request to an entity sets every field that it has.',
  ],
  csharp: [
    'C#: `FromSqlRaw` and `ExecuteSqlRaw` with a value put into the text (the interpolated forms are safe); `Html.Raw`; `BinaryFormatter`, `TypeNameHandling`; `Path.Combine(dir, name)` drops `dir` when `name` is absolute; `Process.Start` through a shell.',
    'A controller or action without `[Authorize]` beside others that have it, or with `[AllowAnonymous]` on the whole class; an entity as a parameter of the action, so that every field can be set.',
  ],
  go: [
    'Go: `fmt.Sprintf` that builds a statement; `exec.Command("sh", "-c", …)`; `text/template` for a page, `template.HTML(…)`; `filepath.Join(dir, name)` cleans `..` and still leaves `dir`; `InsecureSkipVerify`; `math/rand` for a token.',
    'An error that is written to the answer without a `return` after it lets the handler go on. A map or a counter that several requests change without a lock.',
  ],
  php: [
    'PHP: `$_GET`, `$_POST`, `$_COOKIE`, `$_REQUEST`, `php://input` in a statement, in `echo` without `htmlspecialchars`, in `include`, `system`, `unserialize`; a file name kept from `$_FILES`; `==` that says that two different texts are the same (`"0e1" == "0e2"`), `in_array` and `strcmp` without a strict comparison.',
    '`header("Location: …")` without an `exit` behind it lets the rest of the page run. `extract($_POST)` sets variables that are checked later.',
  ],
}

/** What the languages of these files bring of their own, for the question about them. */
export function hintsFor(paths: readonly string[]): string[] {
  const languages = new Set(paths.map((path) => surveyLanguageOf(path)))
  return (Object.keys(HINTS) as SurveyLanguage[]).filter((language) => languages.has(language)).flatMap((language) => HINTS[language])
}

const OTHERS: Readonly<Record<string, WeaknessKind>> = {
  ssrf: 'request_forgery', server_side_request_forgery: 'request_forgery', xss: 'cross_site_scripting', csrf: 'cross_site_request', cross_site_request_forgery: 'cross_site_request', idor: 'missing_access_check', broken_access_control: 'missing_access_check',
  missing_authorization: 'missing_access_check', authorization: 'missing_access_check', authentication: 'weak_sign_in', missing_authentication: 'weak_sign_in', nosql_injection: 'sql_injection', template_injection: 'code_injection', ssti: 'code_injection',
  xxe: 'xml_entities', mass_assignment: 'prototype_pollution', directory_traversal: 'path_traversal', deserialization: 'unsafe_deserialization', hardcoded_secret: 'secret_in_code', information_disclosure: 'data_exposed', business_logic: 'input_not_checked', redos: 'resource_exhaustion',
}

/** The kind as the list of findings has it: as the agent named it, by a name that others use, or null when only its CWE numbers can tell. */
export function kindOfAnswer(said: string): WeaknessKind | null {
  return Object.hasOwn(WHAT, said) ? (said as WeaknessKind) : Object.hasOwn(OTHERS, said) ? OTHERS[said]! : null
}
