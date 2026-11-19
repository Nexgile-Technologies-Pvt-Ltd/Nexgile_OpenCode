/**
 * The file extension a `code` artifact downloads with, from its `language` (ART-17, #250):
 * `bash` saves as `backup.sh`, `python` as `.py`, `typescript` as `.ts`. The viewer's
 * Download (ART-16's `artifactDownloadExtension('code', language)`) asks this. Pure.
 *
 * `language` is what the agent wrote: a Shiki or Linguist name, a common alias or an
 * extension itself (`ts`, `.py`). Anything unknown downloads as `.txt`.
 */

/** Language name or alias (lower case) → extension without the dot. */
const EXTENSIONS: Record<string, string> = {
  // Shells and scripts
  bash: 'sh', sh: 'sh', shell: 'sh', shellscript: 'sh', zsh: 'zsh', fish: 'fish', ksh: 'sh',
  powershell: 'ps1', pwsh: 'ps1', ps1: 'ps1', ps: 'ps1', bat: 'bat', batch: 'bat', cmd: 'cmd',
  // Web
  javascript: 'js', js: 'js', node: 'js', mjs: 'mjs', cjs: 'cjs', jsx: 'jsx',
  typescript: 'ts', ts: 'ts', tsx: 'tsx', mts: 'mts', cts: 'cts',
  html: 'html', htm: 'html', xhtml: 'xhtml', css: 'css', scss: 'scss', sass: 'sass', less: 'less', stylus: 'styl',
  vue: 'vue', svelte: 'svelte', astro: 'astro', php: 'php',
  // Data and config
  json: 'json', jsonc: 'jsonc', json5: 'json5', jsonl: 'jsonl', yaml: 'yaml', yml: 'yaml', toml: 'toml',
  xml: 'xml', ini: 'ini', properties: 'properties', env: 'env', dotenv: 'env', csv: 'csv', tsv: 'tsv',
  graphql: 'graphql', gql: 'graphql', proto: 'proto', protobuf: 'proto', prisma: 'prisma',
  hcl: 'hcl', terraform: 'tf', tf: 'tf', nix: 'nix',
  // Build files whose name is their kind
  dockerfile: 'Dockerfile', docker: 'Dockerfile', makefile: 'mk', make: 'mk', cmake: 'cmake',
  // Systems and general purpose
  python: 'py', py: 'py', python3: 'py', ruby: 'rb', rb: 'rb', perl: 'pl', pl: 'pl', lua: 'lua', r: 'r',
  go: 'go', golang: 'go', rust: 'rs', rs: 'rs', c: 'c', h: 'h', cpp: 'cpp', 'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'hpp',
  csharp: 'cs', 'c#': 'cs', cs: 'cs', fsharp: 'fs', 'f#': 'fs', java: 'java', kotlin: 'kt', kt: 'kt', kts: 'kts',
  scala: 'scala', groovy: 'groovy', gradle: 'gradle', swift: 'swift', objc: 'm', 'objective-c': 'm', 'objective-cpp': 'mm',
  dart: 'dart', elixir: 'ex', erlang: 'erl', haskell: 'hs', hs: 'hs', clojure: 'clj', ocaml: 'ml', julia: 'jl',
  zig: 'zig', nim: 'nim', crystal: 'cr', vb: 'vb', vbnet: 'vb', matlab: 'm', fortran: 'f90', cobol: 'cob',
  solidity: 'sol', wasm: 'wat', asm: 'asm', assembly: 'asm',
  // Query and markup
  sql: 'sql', plsql: 'sql', postgres: 'sql', postgresql: 'sql', mysql: 'sql', sqlite: 'sql',
  markdown: 'md', md: 'md', mdx: 'mdx', tex: 'tex', latex: 'tex', rst: 'rst', asciidoc: 'adoc', diff: 'diff', patch: 'patch',
  mermaid: 'mmd', plaintext: 'txt', text: 'txt', txt: 'txt', log: 'log',
}

/** The extension for `language`, without the dot; `txt` when it is not known. */
export function codeFileExtension(language: string | undefined | null): string {
  const key = (language ?? '').trim().toLowerCase().replace(/^\./, '')
  if (!key) return 'txt'
  return EXTENSIONS[key] ?? 'txt'
}

/** A file name for a code artifact: its name made safe, then the extension (`Backup script` → `backup-script.sh`). */
export function codeFileName(name: string, language: string | undefined | null): string {
  const extension = codeFileExtension(language)
  if (extension === 'Dockerfile') return 'Dockerfile'
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return `${base || 'code'}.${extension}`
}
