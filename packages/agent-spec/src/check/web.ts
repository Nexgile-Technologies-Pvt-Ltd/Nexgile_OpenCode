/** Reads of the web, said before the release (docs/agents/web.md). */
import { type DataSchema, filePath, isOfSites, type Read, useOf, WEB_STEPS } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkWeb(known: Known, add: Add): void {
  const connections = known.pkg.connections?.connections ?? {}
  for (const [name, { kind, access }] of Object.entries(connections)) {
    if (kind !== 'web' || access === 'itself') continue
    add({
      code: 'WRONG_CONNECTION', file: filePath('connections'), path: ['connections', name, 'access'],
      message: `The connection "${name}" leads to the web. An agent never signs in there, so there is no account of a person for it.`,
      fix: `Write "access: itself" ${HERE}.`,
    })
  }
  for (const read of Object.values(known.pkg.reads)) checkRead(known, read, add)
  for (const { id, start = {} } of Object.values(known.pkg.tests)) {
    for (const [name, pages] of Object.entries(start)) {
      const connection = Object.hasOwn(connections, name) ? connections[name]! : null
      if (connection?.kind !== 'web' || connection.sites === undefined || !Array.isArray(pages)) continue
      for (const [index, page] of (pages as Array<{ address?: unknown }>).entries()) {
        const host = typeof page?.address === 'string' && URL.canParse(page.address) ? new URL(page.address).hostname : null
        // a page that must not be reached is a good test, and a slip of the pen looks the same
        if (host === null || isOfSites(host, connection.sites)) continue
        add({
          code: 'PAGE_NOT_ALLOWED', file: filePath('tests', id), path: ['start', name, index, 'address'],
          message: `The connection "${name}" allows only ${listed(connection.sites)}, so nothing in this test reaches the page on "${host}".`,
          fix: `Add "${host}" to "sites" in ${filePath('connections')}, or leave the page here to test that it stays out of reach.`,
        })
      }
    }
  }
}

/** What only a search of the web can be told. */
const OF_THE_WEB = ['finds', 'since', 'until', 'country', 'language'] as const

function checkRead(known: Known, read: Read, add: Add): void {
  const file = filePath('reads', read.id)
  const kind = known.connection(read.connection)?.kind
  if (kind !== undefined && kind !== 'web' && 'search' in read.call) {
    for (const name of OF_THE_WEB) {
      if (read.call[name] === undefined) continue
      add({
        code: 'WRONG_CONNECTION', file, path: ['call', name],
        message: `The read "${read.id}" says "${name}" to its search, and only a search of the web can hear that. The connection "${read.connection}" does not lead to the web.`,
        fix: `Take "${name}" out ${HERE}.`,
      })
    }
  }
  if (kind !== 'web' || useOf(read) === null) return
  if (('search' in read.call || 'ask_web' in read.call) && read.call.until !== undefined && read.call.since === undefined) {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call', 'until'],
      message: `The read "${read.id}" says until when something counts, and not since when.`,
      fix: `Write "since" beside it ${HERE}, with a day such as "2027-01-31" or a field of the input.`,
    })
  }
  if (read.use === 'decide') {
    add({
      code: 'DOCUMENTS_CANNOT_DECIDE', file, path: ['use'],
      message: `The read "${read.id}" takes pages of the web for a decision. Anybody can write there, and nobody of the company has approved it, so they can only explain.`,
      fix: `Write "use: explain" ${HERE}, and put what decides into a rule of the business map. Or search in a knowledge base of the area, whose documents have an owner.`,
    })
  }
  if (!('browse' in read.call) || read.call.steps === undefined) return
  const [, field] = /^\$\{\s*input\.([A-Za-z_][A-Za-z0-9_]*)\s*\}$/.exec(read.call.steps) ?? []
  const steps = field !== undefined && Object.hasOwn(read.input.properties, field) ? read.input.properties[field]! : undefined
  if (field !== undefined && steps === undefined) return
  const problem = steps === undefined ? 'is no list of steps' : problemOfSteps(steps)
  if (problem === null) return
  add({
    code: 'WRONG_CONNECTION', file, path: ['call', 'steps'],
    message: `The browser does the steps in "${read.call.steps}", and this ${problem}.`,
    fix: `Name a field of the input ${HERE}: a list of objects with "do" (one of ${listed([...WEB_STEPS])}), "on" and "with".`,
  })
}

const NAMES = ['do', 'on', 'with']
function problemOfSteps(steps: DataSchema): string | null {
  if (steps.type !== 'array') return 'is no list'
  if (steps.items.type !== 'object') return 'is no list of objects'
  const { properties } = steps.items
  const unknown = Object.keys(properties).find((name) => !NAMES.includes(name))
  if (unknown !== undefined) return `has a field "${unknown}" that no step has`
  const does = Object.hasOwn(properties, 'do') ? properties.do : undefined
  if (does === undefined) return 'does not say what a step does ("do")'
  if (does.type !== 'string') return 'has a "do" that is no text'
  const other = (does.enum as string[] | undefined)?.find((one) => !(WEB_STEPS as readonly string[]).includes(one))
  return other === undefined ? null : `has "${other}", which no browser does`
}
