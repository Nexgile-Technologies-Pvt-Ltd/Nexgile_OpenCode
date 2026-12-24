/**
 * Language utilities for code syntax highlighting.
 * Maps file extensions to language identifiers.
 */
import { fileTypeOf } from '@nexgile/shared/codebase-index/file-types'
import { fileNameParts } from '../../lib/file-name'

/**
 * Map of file extensions to language IDs for syntax highlighting.
 */
export const LANGUAGE_MAP: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  json: 'json',
  md: 'markdown',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
  sh: 'shell',
  bash: 'shell',
  sql: 'sql',
  graphql: 'graphql',
  dockerfile: 'dockerfile',
  toml: 'toml',
  c: 'c',
  cpp: 'cpp',
  h: 'c',
  hpp: 'cpp',
}

/**
 * The highlighter's (Shiki's) language for a language of the product's table of file types (`file-types.ts`), so that a
 * type the code index knows is coloured wherever its code is shown. A language without a grammar is not here: plain text.
 */
const HIGHLIGHTED: Record<string, string> = {
  TypeScript: 'typescript', JavaScript: 'javascript', 'SAP HANA JavaScript': 'javascript', ArkTS: 'typescript',
  Vue: 'vue', Svelte: 'svelte', Astro: 'astro', Python: 'python', Go: 'go', Rust: 'rust', Java: 'java', Kotlin: 'kotlin',
  'C#': 'csharp', 'Visual Basic': 'vb', 'Visual Basic 6': 'vb', 'F#': 'fsharp', Swift: 'swift', Scala: 'scala', Dart: 'dart',
  Groovy: 'groovy', Gradle: 'groovy', 'Jenkins pipeline': 'groovy', Ruby: 'ruby', 'Ruby build file': 'ruby', PHP: 'php',
  C: 'c', 'C with embedded SQL': 'c', 'C++': 'cpp', 'Objective-C': 'objc', Lua: 'lua', Luau: 'luau', Perl: 'perl', 'Perl test': 'perl',
  R: 'r', Julia: 'julia', Elixir: 'elixir', Erlang: 'erlang', 'Erlang application': 'erlang', Clojure: 'clojure', Elm: 'elm', Haskell: 'haskell', OCaml: 'ocaml',
  Zig: 'zig', Nim: 'nim', 'V or Verilog': 'v', Solidity: 'solidity', Shell: 'shell', PowerShell: 'powershell', 'Windows batch': 'bat',
  'Pascal and Delphi': 'pascal', COBOL: 'cobol', Assembler: 'asm', ABAP: 'abap', Apex: 'apex', SAS: 'sas',
  'Protocol Buffers': 'proto', GraphQL: 'graphql', HTML: 'html', 'HTML template': 'html', JSP: 'html', GSP: 'html', 'JSP tag library': 'xml',
  Facelets: 'html', ERB: 'erb', EJS: 'html', Haml: 'haml', Pug: 'pug', Handlebars: 'handlebars', Mustache: 'handlebars',
  Jinja: 'jinja', Twig: 'twig', Liquid: 'liquid', 'ASP.NET Web Forms': 'html', Razor: 'razor', XAML: 'xml', CSS: 'css', SVG: 'xml',
  SQL: 'sql', 'PL/SQL': 'plsql', Prisma: 'prisma', XML: 'xml', 'XML Schema': 'xml', JSON: 'json', Jupyter: 'json', YAML: 'yaml', TOML: 'toml',
  'Settings file': 'ini', '.NET settings': 'xml', '.NET resources': 'xml', '.NET project': 'xml', 'Entity Framework model': 'xml',
  'Java properties': 'properties', BPMN: 'xml', DMN: 'xml', SSIS: 'xml', SSRS: 'xml', CMake: 'cmake', Make: 'makefile', Bazel: 'python', Dockerfile: 'dockerfile',
  'systemd unit': 'systemd',
  Terraform: 'terraform', HCL: 'hcl', Nix: 'nix', Markdown: 'markdown', reStructuredText: 'rst', AsciiDoc: 'asciidoc', LaTeX: 'latex',
}

/**
 * Get language ID from a file path.
 * @param filePath - The file path to detect language from
 * @param explicit - Optional explicit language override
 * @returns Language ID (defaults to 'text')
 */
export function getLanguageFromPath(filePath: string, explicit?: string): string {
  if (explicit) return explicit
  const { name, extension } = fileNameParts(filePath)
  return LANGUAGE_MAP[extension] ?? HIGHLIGHTED[fileTypeOf(name, extension)?.language ?? ''] ?? 'text'
}

/**
 * Format file path for display, replacing home directory with ~.
 * @param filePath - The file path to format
 * @returns Formatted path (e.g., /Users/john/code/file.ts → ~/code/file.ts)
 */
export function formatFilePath(filePath: string): string {
  const homeMatch = filePath.match(/^\/Users\/[^/]+\/(.+)$/)
  if (homeMatch) {
    return `~/${homeMatch[1]}`
  }
  return filePath
}

/**
 * Truncate a file path for display, keeping the filename visible.
 * Truncation priority: middle > start > end
 *
 * @param filePath - The file path to truncate
 * @param maxLength - Maximum character length (default: 60)
 * @returns Truncated path with ellipsis in middle if needed
 *
 * Examples:
 * - ~/very/long/path/to/some/file.ts → ~/very/…/some/file.ts
 * - /extremely/long/path/file.ts → …/long/path/file.ts
 */
export function truncateFilePath(filePath: string, maxLength = 60): string {
  // First format the path (replace home dir with ~)
  const formatted = formatFilePath(filePath)

  if (formatted.length <= maxLength) {
    return formatted
  }

  const parts = formatted.split('/')
  const filename = parts.pop() || ''

  // If filename alone is too long, truncate at end
  if (filename.length >= maxLength - 3) {
    return filename.slice(0, maxLength - 3) + '…'
  }

  // Reserve space for filename + ellipsis + separator
  const availableForPath = maxLength - filename.length - 4 // "…/" + "/" before filename

  if (availableForPath <= 0) {
    return '…/' + filename
  }

  // Try to keep first and last directory parts
  const dirPath = parts.join('/')

  if (dirPath.length <= availableForPath) {
    return formatted // Shouldn't happen but safety check
  }

  // Middle truncation: keep start and end of directory path
  const halfAvailable = Math.floor(availableForPath / 2)
  const startPart = dirPath.slice(0, halfAvailable)
  const endPart = dirPath.slice(-(availableForPath - halfAvailable))

  // Clean up partial directory names at truncation points
  const cleanStart = startPart.includes('/') ? startPart.slice(0, startPart.lastIndexOf('/')) : startPart
  const cleanEnd = endPart.includes('/') ? endPart.slice(endPart.indexOf('/')) : '/' + endPart

  return cleanStart + '/…' + cleanEnd + '/' + filename
}
