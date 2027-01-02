/**
 * Symbol extraction for the local codebase index.
 *
 * Line-based patterns per language family: no parser, no network, fast enough to run on every
 * save. They find the definitions people ask about (functions, classes, interfaces, types,
 * methods, headings), which the index uses to boost matches and to chunk files at definitions.
 * The statements of a database span lines: sql-symbols.ts reads those. The pages and settings of .NET are markup:
 * dotnet-symbols.ts reads them, and Visual Basic. Of the pages and templates of other languages, template-symbols.ts
 * reads the rules, the forms and what they define. The code of SAP and Salesforce is in platform-code.ts, and the rules
 * in their configuration in metadata-symbols.ts. The code of mainframes is in mainframe-code.ts, and Delphi in
 * pascal-symbols.ts.
 */
import {
  modelSymbols, pageSymbols, projectSymbols, resourceSymbols, settingsSymbols, visualBasicSymbols, xamlSymbols,
} from './dotnet-symbols.ts'
import { fileTypeOf } from './file-types.ts'
import { canBeMember, languageByContent, MAINFRAME_READERS } from './mainframe-code.ts'
import { metadataPlatform, metadataSymbols } from './metadata-symbols.ts'
import { DELPHI_FORM, formSymbols, PASCAL, pascalSymbols } from './pascal-symbols.ts'
import { PLATFORM_READERS } from './platform-code.ts'
import { sqlSymbols, withPackagesAndTriggers } from './sql-symbols.ts'
import { TEMPLATE_LANGUAGES, templateSymbols } from './template-symbols.ts'

export type SymbolKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'method'
  | 'variable'
  | 'module'
  | 'heading'
  | 'package'
  | 'procedure'
  | 'trigger'
  /** The address of a Razor page. */
  | 'page'
  /** A named control of a page or a window. */
  | 'control'
  /** The routine that a control calls, where the page names it. */
  | 'handler'
  /** A setting or connection string of a configuration file. */
  | 'setting'
  /** A text or file of a resource file. */
  | 'text'
  /** A condition of a page or template that is a rule: who may see a button, from which amount on. Its text is the name. */
  | 'condition'
  /** A form of a page, by where it is sent. */
  | 'form'
  /** A rule of a platform's configuration (`CodeSymbol.text` says it): a check, a decision, who may do what. */
  | 'rule'
  /** A field of a table or an object. */
  | 'field'
  /** A process of BPMN, and a decision of DMN or a decision table (readers/). */
  | 'process'
  | 'decision'
  /** A load package or one of its data flows, a report, one of its data sets, and a part of a notebook (CIX-10). */
  | 'load'
  | 'report'
  | 'dataset'
  | 'notebook'
  /**
   * A program of SAS, or of a mainframe by the name that others call it; a step of SAS (`data`, `proc`) or of a job of JCL
   * (`CodeSymbol.text` says what that one runs); and a macro.
   */
  | 'program'
  | 'step'
  | 'macro'
  /** A table or a file that one of these reads, and one that it writes. */
  | 'source'
  | 'target'
  /** The sections and paragraphs of a mainframe's program, and its records (CIX-6). */
  | 'section'
  | 'paragraph'
  | 'record'
  /** A job of JCL. */
  | 'job'
  /** A place in the code of assembler or CL that something jumps to. */
  | 'label'
  /** A map of a mainframe's screen. */
  | 'map'

export interface CodeSymbol {
  name: string
  kind: SymbolKind
  /** 1-based line of the definition. */
  line: number
  /**
   * What it belongs to: the table or view of a trigger, the package or type of a procedure or function in it, the control
   * of a handler, the object of a rule.
   */
  of?: string
  /** Which half of a package or type it is: Oracle keeps the specification and the body apart, often in two files. */
  half?: 'spec' | 'body'
  /** The schema such a half is written with, where it is. */
  schema?: string
  /** The file that a page's directive says has its code, as written there. */
  codeFile?: string
  /** The names of a form's fields. */
  fields?: string[]
  /** What it says, where its name does not: the formula and message of a rule, the words of a label. */
  text?: string
}

interface Rule {
  re: RegExp
  kind: SymbolKind
  /** Capture group holding the name (default 1). */
  group?: number
}

const CONTROL_WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'with', 'else', 'new', 'await', 'typeof', 'super', 'constructor'])

const JS_RULES: Rule[] = [
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, kind: 'function' },
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: 'interface' },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, kind: 'type' },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: 'enum' },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?namespace\s+([A-Za-z_$][\w$.]*)/, kind: 'module' },
  // const foo = (...) => / const foo = async function / const Foo = React.forwardRef(
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>|function\b|React\.(?:forwardRef|memo)\b|(?:forwardRef|memo)\s*\()/, kind: 'function' },
  // Exported constants (config objects, registries)
  { re: /^(?:export\s+)(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, kind: 'variable' },
  // Class members: `  async foo(a, b) {`, `  private bar(): void {`, `  static baz = () =>`
  { re: /^\s+(?:(?:public|private|protected|static|readonly|async|override|abstract|get|set)\s+)*(?:\*\s*)?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>\s*)?\([^;]*\)\s*(?::[^={;]+)?\{\s*$/, kind: 'method' },
]

const PY_RULES: Rule[] = [
  { re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*class\s+([A-Za-z_]\w*)/, kind: 'class' },
  { re: /^([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/, kind: 'variable' },
]

const GO_RULES: Rule[] = [
  { re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^type\s+([A-Za-z_]\w*)\s+interface\b/, kind: 'interface' },
  { re: /^type\s+([A-Za-z_]\w*)\s+struct\b/, kind: 'class' },
  { re: /^type\s+([A-Za-z_]\w*)/, kind: 'type' },
]

const RUST_RULES: Rule[] = [
  { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s+([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/, kind: 'class' },
  { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, kind: 'enum' },
  { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)/, kind: 'interface' },
  { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)/, kind: 'type' },
  { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/, kind: 'module' },
  { re: /^\s*impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?([A-Za-z_]\w*)/, kind: 'class' },
]

/** Java, Kotlin, C#, Swift, Scala, Dart: class-like declarations and methods. */
const JVM_LIKE_RULES: Rule[] = [
  { re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|open|data|partial|override|export)\s+)*(?:class|record|object)\s+([A-Za-z_]\w*)/, kind: 'class' },
  { re: /^\s*(?:(?:public|private|protected|internal|static|sealed|export)\s+)*(?:interface|protocol|trait)\s+([A-Za-z_]\w*)/, kind: 'interface' },
  { re: /^\s*(?:(?:public|private|protected|internal|static|export)\s+)*(?:enum|struct)\s+([A-Za-z_]\w*)/, kind: 'enum' },
  { re: /^\s*(?:(?:public|private|protected|internal|static|override|open|suspend|inline|operator|mutating)\s+)*(?:fun|func)\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|synchronized|virtual|override|async|unsafe|extern|new)\s+)+[\w<>\[\],.?\s]*?[\w<>\[\],.?]\s+([A-Za-z_]\w*)\s*\([^;]*$/, kind: 'method' },
]

/** What stands before a definition of Scala: `final case class`, `private[registry] def`, `implicit object`. */
const SCALA_BEFORE = String.raw`^\s*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:(?:private|protected)(?:\[\w+\])?|final|abstract|sealed|implicit|override|lazy|case|inline|open|transparent|opaque|package)\s+)*`
const scala = (word: string): RegExp => new RegExp(SCALA_BEFORE + word + String.raw`\s+([A-Za-z_]\w*)`)
/** Scala writes a method with `def`, which the rules of Java do not know, and a class of values as `case class Name(`, which they take for a method. */
const SCALA_RULES: Rule[] = [
  { re: scala('(?:class|object)'), kind: 'class' },
  { re: scala('trait'), kind: 'interface' },
  { re: scala('enum'), kind: 'enum' },
  { re: scala('def'), kind: 'method' },
  { re: scala('type'), kind: 'type' },
]

/**
 * The policies of Open Policy Agent: its package, and each rule and function by its head, which begins a line: `allow {`,
 * `allow if {`, `deny contains msg if {`, `violations[msg] {`, `verifyPermission(uri, name) {`, and a value by its name
 * (`root := "…"`). `default allow = false` says what a rule is without a body that holds, and is no second definition.
 */
const REGO_NAME = String.raw`^(?!(?:package|import|default|else|some|every|not|with)\b)([A-Za-z_]\w*)`
const REGO_RULES: Rule[] = [
  { re: /^package\s+([A-Za-z_][\w.]*)/, kind: 'module' },
  { re: new RegExp(REGO_NAME + String.raw`\s*\(`), kind: 'function' },
  { re: new RegExp(REGO_NAME + String.raw`\s*(?:\[[^\]]*\]\s*)?(?::?=\s*[^{\s(][^{(]*)?(?:\b(?:if|contains)\b.*|\{.*)$`), kind: 'function' },
  { re: new RegExp(REGO_NAME + String.raw`\s*:?=`), kind: 'variable' },
]

const RUBY_RULES: Rule[] = [
  { re: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/, kind: 'method' },
  { re: /^\s*class\s+([A-Z]\w*)/, kind: 'class' },
  { re: /^\s*module\s+([A-Z]\w*)/, kind: 'module' },
]

const PHP_RULES: Rule[] = [
  { re: /^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?\s*([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*(?:(?:abstract|final)\s+)?class\s+([A-Za-z_]\w*)/, kind: 'class' },
  { re: /^\s*interface\s+([A-Za-z_]\w*)/, kind: 'interface' },
  { re: /^\s*trait\s+([A-Za-z_]\w*)/, kind: 'interface' },
]

const C_RULES: Rule[] = [
  { re: /^\s*(?:typedef\s+)?(?:struct|union|enum)\s+([A-Za-z_]\w*)\s*\{?\s*$/, kind: 'class' },
  { re: /^\s*(?:template\s*<[^>]*>\s*)?class\s+([A-Za-z_]\w*)/, kind: 'class' },
  { re: /^\s*namespace\s+([A-Za-z_]\w*)/, kind: 'module' },
  // Function definitions at column 0: `static int foo(int a)` / `void Foo::bar() {`
  { re: /^(?!\s)(?:[\w*&:<>,]+\s+)+\**&?(?:[A-Za-z_]\w*::)?([A-Za-z_~]\w*)\s*\([^;]*$/, kind: 'function' },
  { re: /^#define\s+([A-Za-z_]\w*)\(/, kind: 'function' },
]

const SHELL_RULES: Rule[] = [
  { re: /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/, kind: 'function' },
  { re: /^\s*function\s+([A-Za-z_][\w-]*)/, kind: 'function' },
]

const SQL_RULES: Rule[] = [
  { re: /^\s*create\s+(?:or\s+replace\s+)?(?:table|view|function|procedure|index|type)\s+(?:if\s+not\s+exists\s+)?([\w."]+)/i, kind: 'type' },
]

const GRAPHQL_PROTO_RULES: Rule[] = [
  { re: /^\s*(?:type|input|interface|enum|union|scalar|message|service)\s+([A-Za-z_]\w*)/, kind: 'type' },
  { re: /^\s*rpc\s+([A-Za-z_]\w*)/, kind: 'method' },
]

const MARKDOWN_RULES: Rule[] = [
  { re: /^#{1,4}\s+(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+\s*)?$/, kind: 'heading' },
]

const ERLANG_RULES: Rule[] = [
  // a function begins in the first column, each of its clauses again
  { re: /^([a-z][\w@]*|'[^']+')\s*\(/, kind: 'function' },
  { re: /^-\s*module\s*\(\s*([a-z][\w@.]*|'[^']+')/, kind: 'module' },
  { re: /^-\s*record\s*\(\s*([a-z][\w@]*|'[^']+')/, kind: 'record' },
  { re: /^-\s*define\s*\(\s*([A-Za-z_][\w@]*)/, kind: 'macro' },
  { re: /^-\s*(?:type|opaque|nominal)\s+([a-z][\w@]*|'[^']+')\s*\(/, kind: 'type' },
  { re: /^-\s*callback\s+([a-z][\w@]*|'[^']+')/, kind: 'interface' },
]

const ELIXIR_RULES: Rule[] = [
  { re: /^\s*def(?:module|impl|protocol)\s+([A-Z][\w.]*)/, kind: 'module' },
  { re: /^\s*def(?:p|macro|macrop|guard|guardp|delegate)?\s+([a-z_]\w*[?!]?)/, kind: 'function' },
]

const LUA_RULES: Rule[] = [
  { re: /^\s*(?:local\s+)?function\s+(?:\w+[.:])*([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*(?:local\s+)?(?:\w+\.)*([A-Za-z_]\w*)\s*=\s*function\b/, kind: 'function' },
]

const PERL_RULES: Rule[] = [
  { re: /^\s*sub\s+([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*package\s+([A-Za-z_][\w:]*)/, kind: 'module' },
]

const POWERSHELL_RULES: Rule[] = [
  { re: /^\s*(?:function|filter|workflow)\s+(?:\w+:)?([A-Za-z_][\w-]*)/i, kind: 'function' },
  { re: /^\s*class\s+([A-Za-z_]\w*)/i, kind: 'class' },
  { re: /^\s*enum\s+([A-Za-z_]\w*)/i, kind: 'enum' },
]

const SOLIDITY_RULES: Rule[] = [
  { re: /^\s*(?:abstract\s+)?(?:contract|library)\s+([A-Za-z_]\w*)/, kind: 'class' },
  { re: /^\s*interface\s+([A-Za-z_]\w*)/, kind: 'interface' },
  { re: /^\s*(?:function|modifier|event|error)\s+([A-Za-z_]\w*)/, kind: 'function' },
  { re: /^\s*(?:struct|enum)\s+([A-Za-z_]\w*)/, kind: 'type' },
]

/** The messages of a standard and their numbers: `InitialUEMessage ::= SEQUENCE {`, `id-S1Setup ProcedureCode ::= 17`, `ifIndex OBJECT-TYPE`. */
const ASN1_RULES: Rule[] = [
  { re: /^([A-Z][\w-]*)\s+DEFINITIONS\b/, kind: 'module' },
  { re: /^(?!DEFINITIONS\b)([A-Z][\w-]*)(?:\s+[A-Z][\w-]*)*\s*(?:\{[^}]*\}\s*)?::=/, kind: 'type' },
  { re: /^([a-z][\w-]*)\s+[A-Z][\w-]*(?:\s+[A-Z][\w-]*)*(?:\s+\{[^}]*\})?\s*::=/, kind: 'variable' },
  { re: /^\s*([a-z][\w-]*)\s+(?:OBJECT-TYPE|OBJECT-IDENTITY|MODULE-IDENTITY|NOTIFICATION-TYPE|TRAP-TYPE)\b/, kind: 'variable' },
]

/** What a build makes: `py_binary(name = "subscriberdb", …)`, and the functions of a `.bzl` file. */
const BAZEL_RULES: Rule[] = [
  { re: /^\s+name\s*=\s*"([^"]+)"/, kind: 'module' },
  { re: /^def\s+([A-Za-z_]\w*)/, kind: 'function' },
]

const TERRAFORM_RULES: Rule[] = [
  { re: /^\s*(?:resource|data)\s+"[^"]+"\s+"([^"]+)"/, kind: 'type' },
  { re: /^\s*(?:module|variable|output|provider)\s+"([^"]+)"/, kind: 'variable' },
]

/** Languages whose functions have several heads in a row, one for each clause: the first is the function. */
const CLAUSES: ReadonlySet<Rule[]> = new Set([ERLANG_RULES, ELIXIR_RULES, REGO_RULES])

/** The endings of Drupal's PHP files that are other programs' too. */
const DRUPAL_ENDINGS = ['module', 'install', 'theme']
/**
 * Whether a `.module`, `.install` or `.theme` file is PHP, as Drupal's are: they begin with `<?php`. A package of Debian
 * lists its files in a `.install`, and a desktop keeps its colours in a `.theme`.
 */
export const isPhpFile = (relPath: string, lines: readonly string[]): boolean =>
  !DRUPAL_ENDINGS.includes(fileExtension(relPath)) || /^\s*<\?php\b/i.test(lines.find(line => line.trim() !== '') ?? '')

const RULES_BY_EXTENSION: Record<string, Rule[]> = {}
function assign(exts: string[], rules: Rule[]) {
  for (const ext of exts) RULES_BY_EXTENSION[ext] = rules
}
assign(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro'], JS_RULES)
assign(['py', 'pyi'], PY_RULES)
assign(['go'], GO_RULES)
assign(['rs'], RUST_RULES)
assign(['java', 'kt', 'kts', 'cs', 'swift', 'dart', 'groovy'], JVM_LIKE_RULES)
assign(['scala'], SCALA_RULES)
assign(['rego'], REGO_RULES)
assign(['rb', 'rake'], RUBY_RULES)
assign(['php', ...DRUPAL_ENDINGS], PHP_RULES)
assign(['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm'], C_RULES)
assign(['sh', 'bash', 'zsh', 'fish'], SHELL_RULES)
assign(['sql'], SQL_RULES)
assign(['graphql', 'gql', 'graphqls', 'gqls', 'proto'], GRAPHQL_PROTO_RULES)
assign(['erl', 'hrl', 'escript'], ERLANG_RULES)
assign(['ex', 'exs'], ELIXIR_RULES)
assign(['lua'], LUA_RULES)
assign(['pl', 'pm'], PERL_RULES)
assign(['ps1', 'psm1'], POWERSHELL_RULES)
assign(['sol'], SOLIDITY_RULES)
assign(['asn1', 'asn', 'mib'], ASN1_RULES)
assign(['bazel', 'bzl', 'build'], BAZEL_RULES)
assign(['tf'], TERRAFORM_RULES)
assign(['md', 'mdx', 'markdown', 'rst'], MARKDOWN_RULES)

export function fileExtension(relPath: string): string {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

/**
 * Whether `relPath` is a file of a database that sql-symbols.ts reads whole: PL/SQL and the endings of SQL other than
 * `.sql`, whose results are kept as they have always been.
 */
export function isDatabaseCode(relPath: string): boolean {
  const ext = fileExtension(relPath)
  const language = ext === 'sql' ? undefined : fileTypeOf('', ext)?.language
  return language === 'SQL' || language === 'PL/SQL'
}

/** The languages whose files are read whole, not line by line. */
const READERS: Record<string, (relPath: string, lines: readonly string[]) => CodeSymbol[]> = {
  'SQL': (_, lines) => sqlSymbols(lines),
  'PL/SQL': (_, lines) => sqlSymbols(lines),
  'Visual Basic': (_, lines) => visualBasicSymbols(lines),
  [PASCAL]: (_, lines) => pascalSymbols(lines),
  [DELPHI_FORM]: (_, lines) => formSymbols(lines),
  'ASP.NET Web Forms': (relPath, lines) => pageSymbols(relPath, lines, cSharpSymbol),
  'Razor': (relPath, lines) => pageSymbols(relPath, lines, cSharpSymbol),
  'XAML': (_, lines) => xamlSymbols(lines),
  '.NET settings': (_, lines) => settingsSymbols(lines),
  '.NET project': (_, lines) => projectSymbols(lines),
  '.NET resources': (_, lines) => resourceSymbols(lines),
  'Entity Framework model': (_, lines) => modelSymbols(lines),
  // what else ends so has no reader: C, Pascal, a page's part
  'Include file': (_, lines) => (lines.slice(0, 100).some(line => /<\?(?:php\b|=)/i.test(line)) ? linesSymbols(PHP_RULES, lines) : []),
  ...Object.fromEntries([...Object.entries(PLATFORM_READERS), ...Object.entries(MAINFRAME_READERS)].map(([language, read]) => [language, (_: string, lines: readonly string[]) => read(lines)])),
}

const readerOf = (relPath: string) => {
  const ext = fileExtension(relPath)
  return ext in RULES_BY_EXTENSION ? undefined : READERS[fileTypeOf('', ext)?.language ?? '']
}

/** Whether symbol extraction knows this file's language. */
export function hasSymbolRules(relPath: string): boolean {
  return fileExtension(relPath) in RULES_BY_EXTENSION || readerOf(relPath) !== undefined || templateLanguage(relPath) !== undefined || canBeMember(relPath)
}

const LINE_CHARS = 400

/** What a line defines by the first of `rules` that finds a name in it. */
function symbolOn(rules: readonly Rule[], line: string, at: number): CodeSymbol | null {
  for (const rule of rules) {
    const match = rule.re.exec(line)
    if (!match) continue
    const name = match[rule.group ?? 1]?.trim()
    if (!name || CONTROL_WORDS.has(name)) continue
    return { name: name.slice(0, 120), kind: rule.kind, line: at }
  }
  return null
}

/** What the lines of a file define, each by itself. */
const linesSymbols = (rules: readonly Rule[], lines: readonly string[]): CodeSymbol[] =>
  lines.flatMap((line, i) => (line.length > LINE_CHARS ? [] : (symbolOn(rules, line, i + 1) ?? [])))

const cSharpSymbol = (line: string, at: number): CodeSymbol | null => (line.length > LINE_CHARS ? null : symbolOn(JVM_LIKE_RULES, line, at))
const phpSymbol = (line: string, at: number): CodeSymbol | null => (line.length > LINE_CHARS ? null : symbolOn(PHP_RULES, line, at))

/** The language of a page or template that template-symbols.ts reads; undefined for every other file. */
export function templateLanguage(relPath: string): string | undefined {
  // Laravel's Blade ends as PHP does
  if (/\.blade\.php$/i.test(relPath)) return 'Blade'
  const language = fileTypeOf('', fileExtension(relPath))?.language
  return language !== undefined && TEMPLATE_LANGUAGES.includes(language) ? language : undefined
}

const BY_LINE: ReadonlySet<string> = new Set(['Visual Basic', 'Visual Basic 6', 'Apex', 'ABAP CDS'])

/** Whether every line of the file says by itself what it defines, so that a large one can be read in pieces. */
export function isReadByLine(relPath: string): boolean {
  const rules = RULES_BY_EXTENSION[fileExtension(relPath)]
  if (templateLanguage(relPath) !== undefined) return false
  return rules ? rules !== MARKDOWN_RULES && rules !== SQL_RULES && !CLAUSES.has(rules) : BY_LINE.has(fileTypeOf('', fileExtension(relPath))?.language ?? '')
}

/** Definitions in a file, in line order. Lines inside fenced code blocks of Markdown are skipped. */
export function extractSymbols(relPath: string, lines: readonly string[]): CodeSymbol[] {
  const platform = metadataPlatform(relPath, lines)
  if (platform) return metadataSymbols(relPath, lines, platform)
  const said = languageByContent(relPath, lines)
  if (said) return MAINFRAME_READERS[said]!(lines)
  const template = templateLanguage(relPath)
  if (template !== undefined) return templateSymbols(template, lines, template === 'Blade' ? phpSymbol : cSharpSymbol)
  const rules = RULES_BY_EXTENSION[fileExtension(relPath)]
  if (!rules) return readerOf(relPath)?.(relPath, lines) ?? []
  const isMarkdown = rules === MARKDOWN_RULES
  const symbols: CodeSymbol[] = []
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.length > LINE_CHARS) continue
    if (isMarkdown && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const symbol = symbolOn(rules, line, i + 1)
    if (!symbol) continue
    const before = symbols.at(-1)
    if (CLAUSES.has(rules) && before?.name === symbol.name && before.kind === symbol.kind) continue
    symbols.push(symbol)
  }
  return rules === SQL_RULES ? withPackagesAndTriggers(symbols, lines) : symbols
}
