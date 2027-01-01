/**
 * DOC-7: **Set up folders** as it is drawn: which structures are offered and which is chosen at the start, the preview with what goes into
 * each folder, how much would be made, and the ways to the agent.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { SettingsDialogProps } from '../../../settings/components/SettingsDialog'
import { en, render, textOf } from '../../__tests__/fixtures'
import { requestOf } from '../ask-agent'
import type { PartItem } from '../model'
import { SetUpFoldersDialog, type SetUpFoldersDialogProps } from '../SetUpFoldersDialog'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const spec = (n: number, over: Record<string, unknown> = {}): PartItem => ({ kind: 'spec', id: id(n), title: `Spec ${n}`, folderId: null, position: null, spec: { id: id(n), title: `Spec ${n}`, repositoryId: null, documents: [], ...over } }) as unknown as PartItem
const SPECS = Array.from({ length: 6 }, (_, i) => spec(i + 1))
const FEATURES = [{ id: id(50), parentId: null, title: 'Checkout', specs: [{ id: id(1) }, { id: id(2) }] }] as unknown as SetUpFoldersDialogProps['features']

const Frame = ({ title, description, children, actions }: SettingsDialogProps) => <form><h2>{title}</h2>{description}{children}{actions}</form>
const view = (over: Partial<SetUpFoldersDialogProps> = {}) =>
  render(createElement(SetUpFoldersDialog, { folders: [], items: [], features: [], repositories: [], mayCreate: true, actions: { arrange: async () => ({ foldersMade: 0, specsMade: 0 }) }, onClose: () => {}, onDone: () => {}, Frame, ...over }))
const chosen = (html: string) => /<input type="radio"[^>]*value="([a-z]+)"[^>]*checked=""/.exec(html)?.[1] ?? /<input type="radio"[^>]*checked=""[^>]*value="([a-z]+)"/.exec(html)?.[1]
const planned = (html: string) => [...html.matchAll(/data-planned-folder="([^"]+)" data-planned-level="(\d)"/g)].map((m) => `${m[2]} ${m[1]}`)

describe('Set up folders', () => {
  test('a project without specs starts with the parts of a new product, filled in with an example', () => {
    const html = view()
    expect(chosen(html)).toBe('parts')
    expect(planned(html)).toEqual(['0 Foundations', '1 Roles and rights', '1 Data', '1 Quality', '0 Sign-in and accounts', '0 Main task of the user', '0 Administration', '0 Interfaces to other systems', '0 Operation'])
    expect(textOf(html)).toContain('9 new folders')
    expect(textOf(html)).toContain('Create 9 folders')
    // the structures for a new product come first
    expect(html.indexOf('data-structure-choice="parts"')).toBeLessThan(html.indexOf('data-structure-choice="features"'))
    expect(html).not.toContain('{{')
  })

  test('a project with specs along features starts with those, and says what stays in no folder', () => {
    const html = view({ items: SPECS, features: FEATURES })
    expect(chosen(html)).toBe('features')
    expect(planned(html)).toEqual(['0 Foundations', '0 Checkout'])
    expect(html).toContain(`data-planned-item="${id(1)}"`)
    expect(textOf(html)).toContain('2 new folders · 2 parts go into folders · 4 parts stay in no folder')
    expect(html.indexOf('data-structure-choice="features"')).toBeLessThan(html.indexOf('data-structure-choice="parts"'))
  })

  test('what a project has nothing for is said and cannot be chosen; while it is read, or could not be, nobody says that there is nothing', () => {
    const none = [en('specs.contents.setUp.features.none'), en('specs.contents.setUp.repositories.none')]
    const nothing = view({ items: SPECS })
    const unknown = view({ items: SPECS, features: null, repositories: null })
    for (const html of [nothing, unknown]) {
      expect(chosen(html)).toBe('parts')
      expect(html.match(/<input type="radio"[^>]*disabled=""/g)).toHaveLength(2)
    }
    for (const words of none) {
      expect(textOf(nothing)).toContain(words)
      expect(textOf(unknown)).not.toContain(words)
    }
    expect(textOf(unknown)).toContain(en('specs.contents.setUp.features.text'))
    expect(textOf(unknown)).toContain(en('specs.contents.setUp.repositories.text'))
  })

  test('what is in a folder already moves only when it is asked for; without the right no spec is started', () => {
    const inFolder = SPECS.map((s) => ({ ...s, folderId: id(80) }))
    const folders = [{ id: id(80), parentId: null, name: 'Foundations', position: 'a', description: null, updatedAt: '2026-12-27T10:00:00.000Z' }]
    const html = view({ items: inFolder, folders })
    expect(html).toContain('data-set-up-everything')
    expect(textOf(html)).toContain(en('specs.contents.setUp.there'))
    expect(html).toContain('data-set-up-start')
    expect(view({ mayCreate: false })).not.toContain('data-set-up-start')
  })

  test('the agent is offered where it can be asked, with a request that fits the project', () => {
    expect(view({ onAskAgent: () => {} })).toContain('data-set-up-ask')
    expect(view()).not.toContain('data-set-up-ask')
    expect(requestOf.propose(0, en)).toBe(en('specs.agent.starters.new.request'))
    // DPH-7: where a feature has one page, nobody asks for specs of a product of which nothing is written
    expect(requestOf.propose(0, en, true)).toBe(en('specs.onePage.starter.request'))
    expect(requestOf.propose(12, en, true)).toBe(en('specs.agent.starters.order.request'))
    expect(requestOf.propose(12, en)).toBe(en('specs.agent.starters.order.request'))
    expect(requestOf.divide('Orders\nand returns', en)).toContain('"Orders and returns"')
    expect(requestOf.review(['Shop', 'Checkout'], en)).toContain('"Shop / Checkout"')
  })
})
