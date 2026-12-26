/**
 * An app that reads a name that a hook of `@nexgile/artifact` does not give: the compiler erases the types, so the page
 * would build with a value that is always undefined. A to-do app that waited for `saved.ready` never put in its tasks.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_HOOK_MEMBERS, appHookFaults } from '../app-source'

const RESOURCES = join(import.meta.dir, '../../../../agent-resources/resources')
const app = (body: string, imports = 'useRows') => `import { useEffect } from 'react'\nimport { ${imports} } from '@nexgile/artifact'\n${body}\nexport default function App() { return null }\n`
const names = (source: string) => appHookFaults(source).map(fault => /^(\w+) gives no "([\w$]+)"/.exec(fault.message)!.slice(1).join('.'))

describe('what a hook gives', () => {
  it('is what the types of the kit say', () => {
    const types = readFileSync(join(RESOURCES, 'artifact-kit/app/nexgile-artifact.d.ts'), 'utf8')
    for (const [hook, members] of Object.entries(APP_HOOK_MEMBERS)) {
      const state = new RegExp(`function ${hook}\\b[^;]*?\\): (\\w+)`).exec(types)![1]!
      const from = types.indexOf(`export interface ${state}`)
      const body = types.slice(from, types.indexOf('\n}', from)).replace(/\/\*[\s\S]*?\*\//g, '')
      expect([hook, [...body.matchAll(/^ {4}(\w+)\??[(:<]/gm)].map(match => match[1]!)]).toEqual([hook, [...members]])
    }
  })
})

describe('a name that a hook does not give', () => {
  it('is named with what the hook gives, and where it stands', () => {
    const source = app(`function Tasks() {\n  const saved = useRows<{ title: string; done: boolean }>('tasks')\n  useEffect(() => {\n    if (saved.loading || !saved.ready) return\n  }, [saved])\n}`)
    expect(appHookFaults(source)).toEqual([
      { message: 'useRows gives no "ready", so it is undefined here. It gives rows, loading, error, readOnly, add, set, update, remove.', line: 6, column: 33 },
    ])
  })

  it('also when the answer is taken apart, with an alias, or with ?.', () => {
    expect(names(app(`const { rows, isLoading, add: addTask, ...rest } = useRows('tasks')`))).toEqual(['useRows.isLoading'])
    expect(names(app(`const ai = ask()\nconst text = ai?.text`, 'useAi as ask'))).toEqual(['useAi.text'])
    expect(names(app(`const save = useDownload()\nconst go = () => save.save({ name: \`\${save.name}.csv\` })`, 'useDownload'))).toEqual(['useDownload.save', 'useDownload.name'])
  })

  it('is not seen in words, comments, types, or where the name is something else', () => {
    for (const body of [
      `const saved = useRows('tasks')\nconst file = 'saved.json'\nconst note = \`saved.csv\` // saved.ready\nconst n = saved.rows.length`,
      `const { ready = true } = useRows('tasks')`,
      `const row = useRows('tasks')\nconst titles = row.rows.map(row => row.title)`,
      `const saved = useRows('tasks')\nfunction Card({ saved }: Props) { return saved.title }`,
      `const saved = useRows('tasks')\nconst titles = list.map((saved, i) => saved.title + i)`,
      `const saved = useRows('tasks')\nconst other = store.saved.ready`,
    ]) expect([body, names(app(body))]).toEqual([body, []])
    expect(names(`const useRows = () => ({ ready: true })\nconst saved = useRows()\nsaved.ready`)).toEqual([])
  })

  it('an apostrophe in the words of the page hides nothing on the next line', () => {
    expect(names(app(`const saved = useRows('tasks')\nconst a = <p>Don't stop</p>\nconst b = saved.ready`))).toEqual(['useRows.ready'])
  })

  it('the starters and the examples of the guide have none', () => {
    const docs = join(RESOURCES, 'docs')
    const files = [join(docs, 'artifact-types/app.md'), ...readdirSync(join(docs, 'artifact-templates')).filter(file => file.endsWith('.tsx')).map(file => join(docs, 'artifact-templates', file))]
    expect(files.length).toBeGreaterThan(3)
    for (const file of files) expect([file, names(readFileSync(file, 'utf8'))]).toEqual([file, []])
  })
})
