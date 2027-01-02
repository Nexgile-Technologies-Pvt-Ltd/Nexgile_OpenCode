/** What somebody reads who asks for help or has mistyped a word: no command of the Runtime leaves them with a list and a guess of their own. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COMMANDS, isCommand, whatIsWrong } from '../help.ts'
import { main } from '../main.ts'

async function run(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  return { code: await main(args, { out: (text) => out.push(text), err: (text) => err.push(text) }, {}), out: out.join('\n'), err }
}
const read = (path: string): string => readFileSync(join(import.meta.dir, path), 'utf8')

test('help names every command, and so does the guide', async () => {
  const all = await run('help')
  expect(all).toMatchObject({ code: 0, err: [] })
  for (const args of [['--help'], ['-h']]) expect(await run(...args)).toEqual(all)
  const named = [...all.out.matchAll(/^ {2}([a-z-]+) {2,}\S/gm)].map(([, name]) => name!)
  expect(named).toEqual(Object.keys(COMMANDS))
  const guide = read('../../../../docs/agents/runtime.md')
  const table = guide.slice(guide.indexOf('| Command | What it does |'), guide.indexOf('Without `--settings` it takes'))
  expect([...table.matchAll(/^\| `([a-z-]+)` \|/gm)].map(([, name]) => name!).sort()).toEqual(named.toSorted())
  // it fits into a terminal of a common width
  expect(Math.max(...all.out.split('\n').map((line) => line.length))).toBeLessThanOrEqual(120)
})

test('each command says how it is used, before it reads a setting, and ends well', async () => {
  for (const name of Object.keys(COMMANDS)) {
    const asked = await run('help', name)
    expect([name, asked.code, asked.err]).toEqual([name, 0, []])
    if (name === 'version') continue
    expect([name, asked.out]).toEqual([name, expect.stringContaining(name === 'check-map' ? 'check-map' : `Usage: ${name} `)])
    for (const flag of ['--help', '-h']) expect([name, await run(name, flag)]).toEqual([name, asked])
  }
  expect(await run('help', 'chekc')).toMatchObject({ code: 2, out: '' })
})

test('the usage of a command names every option that it takes', async () => {
  // those that a program gives, and no person
  const PROGRAMS = ['pages-on-input']
  const files: Record<string, string[]> = {
    'draft-map': ['draft-map', 'draft-map-openapi', 'draft-map-document'], 'try-read': ['try-read'], boxes: ['boxes-command', 'boxes-template'],
    ...Object.fromEntries(['record', 'stops', 'keys', 'settings', 'recovery', 'areas', 'people', 'rules', 'studio', 'report', 'test', 'simulate', 'improve', 'office'].map((one) => [one, [`${one}-command`]])),
  }
  expect([...Object.keys(files), 'run', 'check', 'migrate', 'try-models', 'check-map', 'version'].sort()).toEqual(Object.keys(COMMANDS).sort())
  const lacking: string[] = []
  for (const [name, sources] of Object.entries(files)) {
    const usage = (await run('help', name)).out
    const options = sources.flatMap((one) => [...read(`../${one}.ts`).matchAll(/'?\b([a-z][a-z-]*)'?: (?:(?:text|texts|many|yes)(?=,| [},])|\{ type: '(?:string|boolean)')/g)].map((found) => found[1]!))
    expect([name, options.includes('settings') || options.includes('out') || name === 'try-read']).toEqual([name, true])
    lacking.push(...options.filter((one) => !PROGRAMS.includes(one) && !usage.includes(`--${one}`)).map((one) => `${name} --${one}`))
  }
  expect(lacking).toEqual([])
})

test('a mistyped word is named with the one that was probably meant, and a value never', async () => {
  const wrong: Array<[string[], string]> = [
    [['chekc'], 'Unknown command "chekc". Did you mean "check"? There are: run, check, migrate'],
    [['run', '--setings', 'x'], 'There is no option --setings. Did you mean --settings?'],
    [['record', 'exprot', '--area', 'finance'], 'There is no "record exprot". Did you mean "record export"?'],
    [['record', 'export', '--area', 'finance', '--uot=hidden-word'], 'There is no option --uot. Did you mean --out?'],
    [['record', '--area', 'finance', 'check'], 'What the command should do comes first, as in "record check".'],
    [['areas', 'hidden word'], 'Usage: areas list'],
    [['stops', 'zebra'], 'There is no "stops zebra".'],
    [['stops', 'lift', '--stp', 'hidden-word', '--reason', 'x'], 'There is no option --stp. Did you mean --stop?'],
    [['boxes', 'sevre'], 'There is no "boxes sevre". Did you mean "boxes serve"?'],
    [['office', 'state', '--setting', 'x'], 'There is no option --setting. Did you mean --settings?'],
    [['report', '--too', 'x'], 'There is no option --too. Did you mean --to?'],
    [['draft-map', '--databse=postgres://mia:hidden-word@127.0.0.1/orders'], 'There is no option --databse. Did you mean --database?'],
    [['try-read', '--conection', 'x.yaml'], 'There is no option --conection. Did you mean --connection?'],
  ]
  for (const [args, says] of wrong) {
    const { code, out, err } = await run(...args)
    expect({ args, code, out, says: err[0] }).toEqual({ args, code: 2, out: '', says: expect.stringContaining(says) })
    expect(err.join('\n')).not.toContain('hidden')
    // and then how it is used
    if (isCommand(args[0]!)) expect(err.at(-1)).toStartWith(`Usage: ${args[0]}`)
  }
  // nothing is guessed when the words are right, and something else is not
  expect(whatIsWrong('record', ['export', '--area', 'finance'], (await run('help', 'record')).out)).toBeNull()
})
