/** #2550: what "New change" says to somebody who may not make a page, while a role would help and once the project can only be read. */
import { expect, test } from 'bun:test'
import type { ComponentProps } from 'react'
import { en, render, textOf } from '../../__tests__/fixtures'
import { OnlyRead } from '../../components/only-read'
import { NotYours } from '../NewChangePage'

type Props = ComponentProps<typeof NotYours>
const project = { id: 'p1', key: 'SHOP' } as Props['project']
const client = { call: () => new Promise(() => {}) } as unknown as Props['client']
const said = (role: 'viewer' | 'editor', isOnlyRead: boolean) =>
  textOf(render(<OnlyRead.Provider value={isOnlyRead}><NotYours org={{ orgId: 'o1', slug: 'acme', role } as Props['org']} project={project} client={client} /></OnlyRead.Provider>))

test('a Viewer of the organisation is offered to ask for the role Editor, and somebody else hears who manages the project', () => {
  expect(said('viewer', false)).toStartWith(en('specs.newChange.notAllowed.here'))
  expect(said('viewer', false)).toContain(en('web.roles.ask.lineUnnamed'))
  expect(said('editor', false)).toContain(en('specs.newChange.notAllowed.project'))
})

test('#2550: in a project that can only be read both hear that, and no role is named or offered', () => {
  for (const role of ['viewer', 'editor'] as const) expect(said(role, true)).toBe(en('specs.closing.note.onlyRead'))
})
