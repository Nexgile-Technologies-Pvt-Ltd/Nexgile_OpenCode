/**
 * docs/cloud/single-customer.md says what the files do (CTL-10): the parts that its third step makes are those that the
 * plan tests make, its commands are taken by the programs they start, every warning that a cloud sends has its row, and
 * every link leads somewhere.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { USE } from '../../../scripts/single-customer-cost.ts'
import { taskCommand } from '../../deploy/task.ts'
import { cli } from '../first-start.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const PAGE = join(ROOT, 'docs', 'cloud', 'single-customer.md')
const guide = readFileSync(PAGE, 'utf8')
/** The commands of the page, each on one line and without its note. */
const commands = [...guide.matchAll(/^```sh\n([\s\S]*?)^```$/gm)].flatMap(([, block]) => block!.replaceAll(/\\\n\s*/g, '').split('\n')).map((line) => line.replace(/\s{2,}#.*$/, '').trim()).filter((line) => line && !line.startsWith('#'))
const planTest = (cloud: 'aws' | 'azure') => readFileSync(join(ROOT, 'infra', 'tofu', 'envs', `customer-${cloud}`, 'tests', `${cloud}.tftest.hcl`), 'utf8')
const SECTION = { aws: 'aws_', azure: 'azurerm_' } as const

describe('docs/cloud/single-customer.md', () => {
  test.each(['aws', 'azure'] as const)('the third step makes what the plan test of %s makes', (cloud) => {
    const [, list] = /run "the_first_apply_makes_the_base_without_an_image" \{[\s\S]*?target = \[([\s\S]*?)\]/.exec(planTest(cloud))!
    const planned = list!.split(/[,\s]+/).filter(Boolean).sort()
    const written = commands.filter((line) => line.startsWith('tofu apply') && line.includes(`.${SECTION[cloud]}`) && line.includes('module.cluster')).map((line) => [...line.matchAll(/-target=(\S+)/g)].map(([, target]) => target!).sort())
    expect(written).toEqual([planned])
  })

  test('on Azure the group comes before everything', () => {
    expect(planTest('azure')).toContain('target = [azurerm_resource_group.installation]')
    const building = commands.slice(0, commands.findIndex((line) => line.includes('module.dns_previews')))
    expect(building.filter((line) => line.startsWith('tofu apply')).map((line) => /-target=(\S+)/.exec(line)?.[1] ?? 'all')).toEqual(['azurerm_resource_group.installation', 'module.installation.module.budgets', 'module.installation.module.budgets', 'all'])
  })

  test.each(['aws', 'azure'] as const)('previews of apps on %s: the zone of their domain first, as the plan test makes it', (cloud) => {
    const [, planned] = /run "the_zone_of_the_previews_comes_first" \{[\s\S]*?target = \[(\S+?)\]\n/.exec(planTest(cloud))!
    expect(planned).toContain(`module.dns_previews[0].${SECTION[cloud]}`)
    const written = commands.filter((line) => line.startsWith('tofu apply') && line.includes(`module.dns_previews[0].${SECTION[cloud]}`))
    expect(written).toEqual([`tofu apply -var-file=customers/shop1.tfvars -target='${planned}'`])
  })

  test('every command of our own programs is one that they take', async () => {
    const own = commands.filter((line) => line.includes('first-start.ts'))
    expect(own.length).toBeGreaterThanOrEqual(3)
    for (const line of own) {
      const said: string[] = []
      const words = line.replace('"$platform_image"', `registry.test/platform-api@sha256:${'a'.repeat(64)}`).slice(line.indexOf('first-start.ts') + 'first-start.ts'.length).trim().split(/\s+/)
      const code = await cli(words, { out: () => {}, err: (text) => said.push(text) }, { run: () => { throw new Error('asked the cloud') }, sleep: async () => {} })
      expect([line, code, said]).toEqual([line, 1, ['error: asked the cloud']])
    }
    const tasks = commands.filter((line) => line.includes('infra/deploy/task.ts'))
    const asked = tasks.map((line) => taskCommand(line.slice(line.indexOf(' -- ') + 4).split(/\s+/)).args)
    expect(asked.map((args) => args.slice(0, 2))).toEqual([['installation', 'first-owner'], ['flags', 'set']])
    // the same words as on the page of the part itself, which its own tests hold
    const switched = /`bun run admin (flags set cloud\.previews --enabled true --allow-org)/.exec(readFileSync(join(ROOT, 'docs/cloud/previews.md'), 'utf8'))![1]
    expect(asked[1]!.join(' ')).toStartWith(switched!)
  })

  test('on one machine every command names a service, a program and an option that are there', () => {
    const services = new Set(Object.keys((Bun.YAML.parse(readFileSync(join(ROOT, 'infra/single-customer/compose.yaml'), 'utf8')) as { services: object }).services))
    // also those that stand in a table
    const said = [...guide.matchAll(/docker compose (?:run --rm|exec)(?: -T)? ([a-z0-9-]+)/g)].map(([, service]) => service!)
    expect(new Set(said)).toEqual(new Set(['prepare', 'check', 'platform-1', 'machine', 'restore', 'files-back', 'drill']))
    expect(said.filter((service) => !services.has(service))).toEqual([])
    for (const line of commands.flatMap((one) => one.split(/ && |; /)).filter((one) => /^bun \S+\.ts\b/.test(one))) {
      const [, file, rest] = /^bun (\S+\.ts)\b(.*)$/.exec(line)!
      const source = existsSync(join(ROOT, file!)) ? readFileSync(join(ROOT, file!), 'utf8') : ''
      expect([line, [...rest!.split(' -- ')[0]!.matchAll(/--([a-z][a-z-]*)/g)].map(([, option]) => option!).filter((option) => !source.includes(option))]).toEqual([line, []])
      expect([file, source.length > 0]).toEqual([file, true])
    }
  })

  test('every warning that a cloud sends has its row, and no row is about one that none sends', () => {
    const sent = (['aws', 'azure'] as const).flatMap((cloud) => JSON.parse(`[${/output\.watched == tolist\(\[([^\]]+)\]\)/.exec(planTest(cloud))![1]}]`) as string[])
    const section = guide.slice(guide.indexOf('## Watching'), guide.indexOf('## Backup and restore'))
    const rows = [...section.matchAll(/^\| `([a-z-]+)`/gm)].map(([, name]) => name!)
    expect([...rows].sort()).toEqual([...new Set(sent)].sort())
  })

  test('the table of the costs has the sizes and the people that the script counts with', () => {
    const rows = [...guide.matchAll(/^\| `(small|medium|large)` \| ([\d,]+) \|/gm)].map(([, size, people]) => [size, Number(people!.replace(',', ''))])
    expect(Object.fromEntries(rows)).toEqual(USE.people)
  })

  test('every link leads to a file and a heading that are there', () => {
    // as GitHub makes them: lower case, no signs, a line for each space
    const anchors = (text: string) => new Set([...text.replaceAll(/^```[\s\S]*?^```$/gm, '').matchAll(/^#{1,6} (.+)$/gm)].map(([, title]) => title!.toLowerCase().replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1').replaceAll(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')))
    const broken = [...guide.matchAll(/\]\((?!https?:)([^)#\s]*)(?:#([^)\s]+))?\)/g)].flatMap(([, path, anchor]) => {
      const file = path ? join(dirname(PAGE), path) : PAGE
      if (!existsSync(file)) return [`${path} is not there`]
      return anchor && !anchors(readFileSync(file, 'utf8')).has(anchor) ? [`${path}#${anchor} is not there`] : []
    })
    expect(broken).toEqual([])
  })
})
