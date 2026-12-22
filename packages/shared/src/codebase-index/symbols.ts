/**
 * Symbol extraction for the local codebase index.
 *
 * Line-based patterns per language family: no parser, no network, fast enough to run on every
 * save. They find the definitions people ask about (functions, classes, interfaces, types,
 * methods, headings), which the index uses to boost matches and to chunk files at definitions.
 * The statements of a database span lines: sql-symbols.ts reads those.
 */
import { fileTypeOf } from './file-types.ts'
import { sqlSymbols, withPackagesAndTriggers } from './sql-symbols.ts'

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

export interface CodeSymbol {
  name: string
  kind: SymbolKind
  /** 1-based line of the definition. */
  line: number
  /** What it belongs to: the table or view of a trigger, the package or type of a procedure or function in it. */
  of?: string
  /** Which half of a package or type it is: Oracle keeps the specification and the body apart, often in two files. */
  half?: 'spec' | 'body'
  /** The schema such a half is written with, where it is. */
  schema?: string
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
  { re: /^\s+(?:(?:public|private|protected|static|readonly|async|override|abstract|get|set)\s+)*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^;]*\)\s*(?::\s*[^={;]+)?\s*\{\s*$/, kind: 'method' },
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
  { re: /^\s*(?:(?:public|private|protected|internal|static|final|abstract|synchronized|virtual|override|async|unsafe|extern|new)\s+)+[\w<>\[\],.?\s]+?\s+([A-Za-z_]\w*)\s*\([^;]*$/, kind: 'method' },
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
  { re: /^#{1,4}\s+(.+?)\s*#*\s*$/, kind: 'heading' },
]

const RULES_BY_EXTENSION: Record<string, Rule[]> = {}
function assign(exts: string[], rules: Rule[]) {
  for (const ext of exts) RULES_BY_EXTENSION[ext] = rules
}
assign(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro'], JS_RULES)
assign(['py', 'pyi'], PY_RULES)
assign(['go'], GO_RULES)
assign(['rs'], RUST_RULES)
assign(['java', 'kt', 'kts', 'cs', 'swift', 'scala', 'dart', 'groovy'], JVM_LIKE_RULES)
assign(['rb', 'rake'], RUBY_RULES)
assign(['php'], PHP_RULES)
assign(['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm'], C_RULES)
assign(['sh', 'bash', 'zsh', 'fish'], SHELL_RULES)
assign(['sql'], SQL_RULES)
assign(['graphql', 'gql', 'proto'], GRAPHQL_PROTO_RULES)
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

/** Whether symbol extraction knows this file's language. */
export function hasSymbolRules(relPath: string): boolean {
  return fileExtension(relPath) in RULES_BY_EXTENSION || isDatabaseCode(relPath)
}

/** Definitions in a file, in line order. Lines inside fenced code blocks of Markdown are skipped. */
export function extractSymbols(relPath: string, lines: readonly string[]): CodeSymbol[] {
  const rules = RULES_BY_EXTENSION[fileExtension(relPath)]
  if (!rules) return isDatabaseCode(relPath) ? sqlSymbols(lines) : []
  const isMarkdown = rules === MARKDOWN_RULES
  const symbols: CodeSymbol[] = []
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.length > 400) continue
    if (isMarkdown && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    for (const rule of rules) {
      const match = rule.re.exec(line)
      if (!match) continue
      const name = match[rule.group ?? 1]?.trim()
      if (!name || CONTROL_WORDS.has(name)) continue
      symbols.push({ name: name.slice(0, 120), kind: rule.kind, line: i + 1 })
      break
    }
  }
  return rules === SQL_RULES ? withPackagesAndTriggers(symbols, lines) : symbols
}
