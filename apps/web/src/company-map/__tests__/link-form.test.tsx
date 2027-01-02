/** The form of a link (CMP-4): groups that lie in groups (#2215). Whoever says so once can ask for a group with everything below it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { LinkSchema } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import de from '@nexgile/shared/i18n/locales/de.json'
import { canLieInside, LinkFields, stillInside } from '../write/LinkFields'

setupI18n()
/** The app adds its languages while it runs (`app-strings.ts`). Here they are let in for these tests alone. */
const languages = i18n.services.languageUtils as unknown as { supportedLngs: unknown }
const before = languages.supportedLngs
beforeAll(() => { languages.supportedLngs = false })
afterAll(async () => { await i18n.changeLanguage('en'); languages.supportedLngs = before })
const GROUPS = { title: 'Lies in', from: { object: 'group', fields: ['parentId'] }, to: { object: 'group', fields: ['groupId'] }, many: 'from' }
const WHOLE = { id: 'group-in-group', state: 'draft', source: { kind: 'person', ref: 'Somebody' }, owner: 'role:sales-head', valid: { from: '2027-01-01', until: null } }

test('rows lie in each other where each of them always leads to one other row of its table', () => {
  expect([GROUPS, { ...GROUPS, inside: true }].map(canLieInside)).toEqual([true, true])
  const others = [{ ...GROUPS, to: { object: 'product', fields: ['groupId'] } }, { ...GROUPS, many: 'both' }, { ...GROUPS, when: { field: 'type', equals: 1 } }, { from: { thing: 'group' }, to: { thing: 'group' }, many: 'from' }, {}]
  expect(others.map(canLieInside)).toEqual([false, false, false, false, false])
  // what the form says is what the format takes, and no change of the form leaves something behind that it refuses
  expect(LinkSchema.safeParse({ ...WHOLE, ...GROUPS, inside: true }).success).toBe(true)
  for (const other of others.slice(0, 3)) {
    expect(LinkSchema.safeParse({ ...WHOLE, ...other, inside: true }).success).toBe(false)
    expect(stillInside({ ...other, inside: true })).toEqual(other)
  }
  expect(stillInside({ ...GROUPS, inside: true })).toEqual({ ...GROUPS, inside: true })
})

describe('the form', () => {
  const draw = (content: Record<string, unknown>): string => renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <LinkFields content={content} disabled={false} calls={{ list: () => Promise.reject(new Error('nobody asks here')) }} named={{ titleOf: ({ id }: { id: string }) => (id === 'group' ? 'Product group' : id) } as never} objects={new Map()} onPick={() => {}} onChange={() => {}} />
    </I18nextProvider>,
  )
  const box = (html: string): string | null => /<label[^>]*data-link-inside="">.*?<\/label>/.exec(html)?.[0] ?? null

  test('asks it there and nowhere else, and what stands there already can be taken out again', () => {
    expect(box(draw(GROUPS))).toContain('Each “Product group” lies in the one that it points to')
    expect(box(draw(GROUPS))).not.toContain('checked=""')
    expect(box(draw({ ...GROUPS, inside: true }))).toContain('checked=""')
    expect(box(draw({ ...GROUPS, to: { object: 'product', fields: ['groupId'] } }))).toBeNull()
    expect(box(draw({ ...GROUPS, many: 'both', inside: true }))).toContain('checked=""')
  })
  test('says it in the language of whoever reads it', async () => {
    i18n.addResourceBundle('de', 'translation', de)
    await i18n.changeLanguage('de')
    expect(box(draw(GROUPS))).toContain('Jeder Eintrag von „Product group“ liegt in dem, auf den er zeigt')
  })
})
