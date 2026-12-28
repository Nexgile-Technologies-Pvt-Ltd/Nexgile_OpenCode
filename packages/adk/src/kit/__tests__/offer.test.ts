/** An email in the package's own words, and people outside who answer, in TypeScript (./packages/offer.ts): the same as in YAML (packages/agent-spec/fixtures/v1/offer). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, role, workflow } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import offer from './packages/offer.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/offer')

test('the words of an email and who outside may answer are the same in TypeScript and in YAML', () => {
  const built = build(offer)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.actions['publish-report']!.approval).toMatchObject({ mail: { allow: ['amount'] }, outside: { people: [{ email: 'audit@auditor.test', name: 'Audit Office', language: 'de' }], files: ['${input.report}'] } })
})

test('a "mail" or an "outside" of another shape is refused with what belongs there', () => {
  const messages = (wrong: Record<string, unknown>) => {
    const flow = workflow('ask', { timeZone: 'UTC', case: { key: 'one', keep: '1d' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: {}, deadline: '2d' }, (w) => {
      w.ask('ask', { to: role('a'), question: 'Q?', form: [{ id: 'note', label: 'Note', kind: 'text' }], deadline: '1h', ...wrong })
    })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), contents: [flow] }))
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  const mail = { texts: { en: { subject: 'S', text: 'T' } } }
  const outside = { people: [{ email: 'a@partner.test' }] }
  expect(messages({ mail, outside })).toEqual([])
  expect(messages({ mail: 'Please' })[0]).toContain('"mail" holds the words of the email: { texts: { en:')
  expect(messages({ mail: { texts: { en: 'Please' } } })[0]).toContain('"mail.texts.en" holds a subject and a text:')
  expect(messages({ mail: { texts: { fr: { subject: 'S', text: 'T' } } } })[0]).toContain('"mail.texts" has no field "fr".')
  expect(messages({ mail: { texts: { en: { subject: 'S', text: 'T', fields: { note: { title: 'x' } } } } } })[0]).toContain('"mail.texts.en.fields.note" has no field "title".')
  expect(messages({ mail, outside: { email: 'a@partner.test' } })[0]).toContain('"outside" says who outside the company may answer:')
  expect(messages({ mail, outside: { people: [{ mail: 'a@partner.test' }] } })[0]).toContain('outside.people[0] has no field "mail".')
  // what the kit cannot know, the format says
  expect(messages({ outside })[0]).toContain('nobody has written it')
})
