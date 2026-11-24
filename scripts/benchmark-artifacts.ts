/**
 * ART-64 (#306): runs the Claude benchmark's 12 prompts on our side and builds the comparison page,
 * in one command:
 *
 *   bun run electron:build          # once, after code changes
 *   bun run benchmark:artifacts     # BENCH_OUT=<folder> to choose the run folder
 *
 * Writes everything into one run folder (default `benchmark-out/<date>`): our side under
 * `nexgile/<prompt-id>/`, an empty `claude/<prompt-id>/` per prompt with a README saying what a
 * person captures from claude.ai, `run.json`, and `comparison.html`. Extra arguments go to
 * Playwright (for example `--workers=3`). BENCH_ONLY=<id,id> runs only those prompts. On Linux
 * without a display it runs under xvfb-run. Needs DEEPSEEK_API_KEY.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const bench = JSON.parse(readFileSync(join(root, 'apps/electron/e2e/fixtures/benchmark/prompts.json'), 'utf8')) as {
  version: number; widths: number[]; heights: Record<string, number>; prompts: Array<{ id: string; prompt: string }>
}
const date = new Date().toISOString().slice(0, 10)
const out = resolve(process.env.BENCH_OUT ?? join(root, 'benchmark-out', date))

if (!process.env.DEEPSEEK_API_KEY) {
  console.error('DEEPSEEK_API_KEY is not set: the benchmark runs our side with a real model.')
  process.exit(2)
}

// The Claude side: one folder per prompt, filled by a person
for (const p of bench.prompts) mkdirSync(join(out, 'claude', p.id), { recursive: true })
const readme = join(out, 'claude', 'README.md')
if (!existsSync(readme)) {
  const sizes = bench.widths.map(w => `${w} x ${bench.heights[String(w)] ?? 800}`).join(' and ')
  writeFileSync(readme, `# Claude side of the artifacts benchmark (ART-64)

For each prompt below, in claude.ai with the default model:

1. Start a new chat and paste the prompt exactly as written.
2. When the artifact is done, open it and take four screenshots of the artifact alone (not the chat),
   at ${sizes} px, in the light and dark theme. Save them in this folder's \`<prompt-id>/\` folder as
   ${bench.widths.flatMap(w => ['light', 'dark'].map(t => `\`${w}-${t}.png\``)).join(', ')}.
   In Chrome, DevTools' device toolbar sets the size; claude.ai's theme is under Settings, Appearance.
3. Optionally keep \`chat.png\` (the chat with the artifact open) and \`notes.txt\` (anything a
   reviewer should know, such as an error you saw or a retry).

Then fill in \`meta.json\` here, for example
\`{ "date": "${date}", "plan": "Pro", "model": "the default model's name", "by": "your name" }\`,
and run \`bun scripts/build-benchmark-comparison.ts ${out}\`.

${bench.prompts.map((p, i) => `## ${i + 1}. ${p.id}\n\n${p.prompt}\n`).join('\n')}`)
}

const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim()
writeFileSync(join(out, 'run.json'), `${JSON.stringify({ date, commit, model: 'deepseek-chat', prompts: bench.version, only: process.env.BENCH_ONLY ?? null }, null, 2)}\n`)

const playwright = ['playwright', 'test', '--config', 'apps/electron/e2e/playwright.config.ts', 'artifacts-benchmark.e2e.ts', '--trace', 'off', ...process.argv.slice(2)]
const needsXvfb = process.platform === 'linux' && !process.env.DISPLAY
const [command, args] = needsXvfb
  ? ['xvfb-run', ['-a', '--server-args=-screen 0 1920x1200x24', 'bunx', ...playwright]]
  : ['bunx', playwright]
const run = spawnSync(command, args as string[], { cwd: root, stdio: 'inherit', env: { ...process.env, BENCH_OUT: out } })

const build = spawnSync('bun', [join(root, 'scripts/build-benchmark-comparison.ts'), out], { cwd: root, stdio: 'inherit' })
console.log(`\nRun folder: ${out}`)
process.exit(run.status || build.status || 0)
