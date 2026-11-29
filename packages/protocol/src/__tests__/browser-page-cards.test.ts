import { describe, expect, it } from 'bun:test'
import {
  blockedByDialogNote,
  browserPageCardSite,
  describePageCardForAgent,
  fileDialogFilters,
  fileMatchesAccept,
  isBlockingPageCard,
  isPickerValue,
  resolvePickValue,
  type BrowserFieldPickerCard,
} from '../browser-page-cards'

describe('browser page cards (BRW-11)', () => {
  it('names the site that asks, and only dialogs hold the page', () => {
    expect(browserPageCardSite('http://localhost:4200')).toBe('localhost:4200')
    expect(browserPageCardSite('not a url')).toBeUndefined()
    expect(isBlockingPageCard({ type: 'dialog', id: 'a', kind: 'alert', message: '', since: 0 })).toBe(true)
    expect(isBlockingPageCard({ type: 'print', id: 'p', since: 0 })).toBe(false)
    expect(isBlockingPageCard(null)).toBe(false)
  })

  it('tells the agent what each card asks and how to answer it', () => {
    expect(describePageCardForAgent({ type: 'dialog', id: 'a', kind: 'alert', message: 'Saved!', since: 0 })).toContain('call browser_handle_dialog with accept true')
    expect(describePageCardForAgent({ type: 'dialog', id: 'b', kind: 'beforeunload', message: '', since: 0 })).toContain('"Leave this page?"')
    expect(describePageCardForAgent({ type: 'print', id: 'c', since: 0, origin: 'https://shop.test' })).toContain('asked to print from shop.test')
    expect(describePageCardForAgent({ type: 'file', id: 'd', accept: [], multiple: false, directory: true, current: [], since: 0 })).toContain('asks for a folder')
    const list = describePageCardForAgent({ type: 'field', id: 'e', kind: 'select', value: 'a', options: Array.from({ length: 20 }, (_, i) => ({ value: `v${i}`, label: `Label ${i}` })), since: 0 })
    expect(list).toContain('"v0" (Label 0)')
    expect(list).toContain('… 5 more')
    expect(blockedByDialogNote({ type: 'dialog', id: 'f', kind: 'confirm', message: 'Sure?', since: 0 })).toContain('Nothing was done')
  })

  it('resolves pick values by the field kind', () => {
    const select: BrowserFieldPickerCard = { type: 'field', id: 's', kind: 'select', value: '', options: [{ value: 'de', label: 'Germany' }, { value: 'off', label: 'Off', disabled: true }], since: 0 }
    expect(resolvePickValue(select, ['germany'])).toBe('de')
    expect(() => resolvePickValue(select, ['Off'])).toThrow('disabled')
    expect(() => resolvePickValue(select, ['Spain'])).toThrow('no option')
    expect(resolvePickValue({ ...select, multiple: true }, ['de'])).toEqual(['de'])
    const week: BrowserFieldPickerCard = { type: 'field', id: 'w', kind: 'week', value: '', since: 0 }
    expect(resolvePickValue(week, ['2026-W46'])).toBe('2026-W46')
    expect(() => resolvePickValue(week, ['2026-46'])).toThrow('2026-W46')
    expect(isPickerValue('datetime-local', '2026-11-10T13:05')).toBe(true)
    expect(isPickerValue('time', '25:00')).toBe(false)
  })

  it('matches files against the field accept list and builds dialog filters', () => {
    expect(fileMatchesAccept('a.PDF', ['.pdf'])).toBe(true)
    expect(fileMatchesAccept('photo.png', ['image/*'])).toBe(true)
    expect(fileMatchesAccept('notes.txt', ['image/*', '.pdf'])).toBe(false)
    expect(fileMatchesAccept('anything.bin', [])).toBe(true)
    const filters = fileDialogFilters(['.pdf', 'image/png'])
    expect(filters[0]!.extensions.sort()).toEqual(['pdf', 'png'])
    expect(filters[1]).toEqual({ name: 'All files', extensions: ['*'] })
    expect(fileDialogFilters([])).toEqual([])
  })
})
