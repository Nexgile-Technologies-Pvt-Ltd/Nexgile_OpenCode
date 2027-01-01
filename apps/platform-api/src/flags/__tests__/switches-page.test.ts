/**
 * LST-6 (#2406): docs/cloud/switches.md proposes in which order the parts of Cowork are turned on. Each switch that is off stands there once, with for whom it is first and what to
 * watch; one that was taken out of the code, or is on by itself, is not proposed any more; and what a line needs before it stands above it, so that the order can be followed.
 */
import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { FLAGS } from '../registry.ts'

const CLOUD = resolve(import.meta.dir, '../../../../../docs/cloud')
const page = readFileSync(join(CLOUD, 'switches.md'), 'utf8')
const runbook = readFileSync(join(CLOUD, '../runbooks/kill-switches.md'), 'utf8')

/** The lines of the tables, in the order of the page. */
const lines = [...page.matchAll(/^\| \[`(cloud\.[a-z_.]+)`\]\(([^)]+)\) \|(.*)\|$/gm)].map(([, key, guide, rest]) => ({ key: key!, guide: guide!, cells: rest!.split(/(?<!\\)\|/).map((cell) => cell.trim()) }))
const proposed = lines.map(({ key }) => key)
/** It closes the sign-up, so it is no part that people get. */
const NO_PART = ['cloud.beta_allowlist']

test('every switch of Cowork that is off has one line, and no other one has any', () => {
  const off = Object.values(FLAGS).filter((flag) => flag.key.startsWith('cloud.') && !flag.defaultOn).map(({ key }) => key)
  expect(proposed.toSorted()).toEqual(off.filter((key) => !NO_PART.includes(key)).toSorted())
  for (const key of NO_PART) expect(page).toContain(`- \`${key}\``)
  expect(proposed.length).toBeGreaterThan(40)
})

test('each line says what people get, what it needs, for whom it is first and what to watch, and leads to how it is turned off', () => {
  for (const { key, guide, cells } of lines) {
    expect({ key, cells: cells.length, empty: cells.filter((cell) => cell.length < 7) }).toEqual({ key, cells: 4, empty: [] })
    expect({ key, guide }).toEqual({ key, guide: `../runbooks/kill-switches.md#${key.replaceAll('.', '')}` })
    expect(runbook).toContain(`\n### ${key}\n`)
    const to = /\]\((?!https:)([^)#]+)/.exec(cells[0]!)?.[1]
    // one of them is a line under the message box, which the page about the workspace has
    expect({ key, isThere: to !== undefined && existsSync(join(CLOUD, to)) }).toEqual({ key, isThere: true })
  }
})

test('what a line needs stands above it', () => {
  const late = lines.flatMap(({ key, cells }, at) => [...cells[1]!.matchAll(/`(cloud\.[a-z_]+)`/g)].map(([, needs]) => needs!).filter((needs) => proposed.indexOf(needs) >= at || !proposed.includes(needs)).map((needs) => `${key} needs ${needs}`))
  expect(late).toEqual([])
})
