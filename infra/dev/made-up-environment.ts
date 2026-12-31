/**
 * What the fake model answers when it is asked to describe what a repository needs (MCH-4, "Write it for me";
 * `apps/platform-api/src/environments/propose/question.ts`): a few plain rules over the files in the question, so that the whole way (write, build, repair,
 * pull request) can be looked at and tested without a provider. Like a real model it can overlook something the first time: what the log then asks for
 * ("npm run generate") it adds at the next try. Development and test only.
 */
import { messageText, type FakeResponder } from '../../apps/electron/e2e/support/fake-llm-server.ts'

export interface EnvironmentQuestion {
  instructions: string
  message: string
}

interface Written {
  steps: string[]
  check: string | null
  path?: string[]
  variables?: Record<string, string>
  why: string[]
}

const answer = ({ steps, check, path = [], variables = {}, why }: Written): string => {
  const list = (items: readonly string[]) => items.map((item) => `  - ${JSON.stringify(item)}`).join('\n')
  return [
    '<environment>',
    steps.length > 0 ? `steps:\n${list(steps)}` : 'steps: []',
    ...(check === null ? [] : [`check: ${JSON.stringify(check)}`]),
    ...(path.length > 0 ? [`path:\n${list(path)}`] : []),
    ...(Object.keys(variables).length > 0 ? [`variables:\n${Object.entries(variables).map(([name, value]) => `  ${name}: ${JSON.stringify(value)}`).join('\n')}`] : []),
    '</environment>',
    '<why>',
    ...why.map((line) => `- ${line}`),
    '</why>',
    '<hosts>',
    '</hosts>',
  ].join('\n')
}

const GO = '1.25.5'

function write(files: ReadonlyMap<string, string>, paths: string): Written {
  const has = (name: string) => files.has(name) || new RegExp(`(?:^|[\\s,])${name.replaceAll('.', '\\.')}(?=$|[\\s,])`, 'm').test(paths)
  const text = (name: string) => files.get(name) ?? ''
  const manifest = ((): { scripts?: Record<string, string>; dependencies?: object; devDependencies?: object } | null => {
    try {
      return files.has('package.json') ? JSON.parse(text('package.json')) : null
    } catch {
      return null
    }
  })()
  if (manifest) {
    const [tool, install] = has('pnpm-lock.yaml') ? ['pnpm', 'pnpm install --frozen-lockfile'] : has('yarn.lock') ? ['yarn', 'yarn install --frozen-lockfile'] : has('bun.lock') ? ['bun', 'bun install --frozen-lockfile'] : ['npm', has('package-lock.json') ? 'npm ci' : 'npm install --no-audit --no-fund']
    const script = ['test', 'typecheck', 'lint', 'build'].find((name) => manifest.scripts?.[name])
    return { steps: [install!], check: script ? `${tool} run ${script}` : 'npm ls', why: [`The lock file says that ${tool} installs it.`, script ? `The check is the script "${script}" of package.json.` : 'There is no script to try, so the check lists what is installed.'] }
  }
  if (has('pyproject.toml') || has('requirements.txt')) {
    const version = /^\d+\.\d+/.exec(text('.python-version'))?.[0] ?? '3.12'
    const steps = has('uv.lock') ? ['uv sync --frozen'] : [`uv venv --python ${version}`, has('requirements.txt') ? 'uv pip install -r requirements.txt' : 'uv pip install -e .']
    return { steps, check: '.venv/bin/python -m unittest', why: ['uv installs it into .venv.', 'The check runs the tests of the standard library.'] }
  }
  if (has('go.mod')) {
    const version = /^go (\d+\.\d+(?:\.\d+)?)$/m.exec(text('go.mod'))?.[1]
    return { steps: [`mkdir -p ~/.local && curl -fsSL https://go.dev/dl/go${GO}.linux-amd64.tar.gz | tar -xz -C ~/.local`, 'go mod download'], path: ['~/.local/go/bin'], check: 'go test ./...', why: [`go.mod asks for Go ${version ?? 'without a version'}; ${GO} is the newest that has it.`] }
  }
  if (has('Cargo.toml')) return { steps: ['curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path', 'cargo fetch'], path: ['~/.cargo/bin'], check: 'cargo test', why: ['Cargo.toml says that it is Rust.'] }
  if (has('Makefile') && /^test:/m.test(text('Makefile'))) return { steps: ['make'], check: 'make test', why: ['The Makefile builds and tests it.'] }
  return { steps: [], check: null, why: ['There is nothing to install.'] }
}

/** Null: the question is none of these. */
export function madeUpEnvironment({ instructions, message }: EnvironmentQuestion): string | null {
  if (!instructions.startsWith('You describe what the code of a repository needs')) return null
  // Of a described folder its own files count, called as they are called there
  const folder = /^The repository \S+, folder (.+)\. Its files:$/m.exec(message)?.[1]
  const own = (path: string) => (folder === undefined ? path : path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null)
  const files = new Map([...message.matchAll(/<file path="([^"\n]+)">\n([\s\S]*?)\n<\/file>/g)].flatMap(([, path, text]) => (own(path!) === null ? [] : [[own(path!)!, text!] as const])))
  const written = write(files, /<paths>\n([\s\S]*?)\n<\/paths>/.exec(message)?.[1] ?? '')
  // What each failed try asked for, in the order in which it was asked for
  for (const [, log] of message.matchAll(/<log>\n([\s\S]*?)\n<\/log>/g)) {
    const forgotten = [...new Set([...log!.matchAll(/\b[Rr]un "?((?:(?:npm|pnpm|yarn) run|make) [\w:-]+)"? first/g)].map(([, command]) => command!))].filter((command) => !written.steps.includes(command))
    written.steps.push(...forgotten)
    if (forgotten.length > 0) written.why.unshift(`The check needs what "${forgotten[0]}" makes, so it runs before it now.`)
  }
  return answer(written)
}

/** The model of the local stack that is asked for a description (`apps/platform-api/src/environments/propose/env.ts`). */
export const ENVIRONMENT_FAKE_MODEL = 'nexgile-fake-environment'

export const playMadeUpEnvironment: FakeResponder = (body) => {
  if (body?.model !== ENVIRONMENT_FAKE_MODEL || !Array.isArray(body.messages)) return undefined
  const of = (roles: readonly string[]) => body.messages.filter((message: { role?: string }) => roles.includes(message?.role ?? '')).map(messageText).join('\n\n')
  const [instructions, message] = [of(['system', 'developer']), of(['user'])]
  const content = madeUpEnvironment({ instructions, message })
  const tokens = (text: string) => Math.ceil(text.length / 4)
  return content === null ? undefined : { content, usage: { prompt_tokens: tokens(instructions + message), completion_tokens: tokens(content) } }
}
