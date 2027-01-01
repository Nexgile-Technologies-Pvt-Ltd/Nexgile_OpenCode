/** The name that a screen reader says holds the words on the button, in every language (scripts/i18n/heard-names.ts). */
import { describe, expect, it } from 'bun:test'
import { MadeFrom, hashOf, itemsOf, type Messages } from '../../packages/shared/src/i18n/translation-items'
import { checkLanguage } from '../check-translations'
import { holds, nameProblem, namesIn, shownBeside } from '../i18n/heard-names'

const ENGLISH: Messages = {
  'a.end': 'End', 'a.endOf': 'End: {{name}}', 'a.busy': 'Ending…', 'a.open': 'Open', 'a.openOf': 'Open {{name}}', 'a.hint': 'Opens in a new tab',
  'a.more_one': '+{{count}} more', 'a.more_other': '+{{count}} more', 'a.moreOf_one': '+{{count}} more file', 'a.moreOf_other': '+{{count}} more files', 'a.b.end': 'End',
}
const pairs = (code: string) => namesIn(code, ENGLISH)

describe('the names of the buttons of a page', () => {
  it('are found with the texts that stand on them, also where a key is put together', () => {
    expect(pairs(`<Button aria-label={t('a.endOf', { name })}>{t('a.end')}</Button>`)).toEqual([['a.endOf', 'a.end']])
    expect(pairs('const P = \'a\'\nconst B = `${P}.b`\nconst x = <SecondaryButton aria-label={t(`${P}.endOf`)}>{t(`${B}.end`)}</SecondaryButton>')).toEqual([['a.endOf', 'a.b.end']])
    const inside = (own: string) => `const P = 'none'\nfunction Page() {\n  const P = '${own}' as const\n  return list.map((one) => { return <Button aria-label={t(\`\${P}.endOf\`)}>{t(\`\${P}.end\`)}</Button> })\n}`
    expect(pairs(inside('a'))).toEqual([['a.endOf', 'a.end']])
    expect(pairs(inside('c'))).toEqual([])
    expect(pairs(`<a aria-label={t('a.openOf')}><span><b>{t('a.open')}</b></span></a>`)).toEqual([['a.openOf', 'a.open']])
  })
  it('belong together only where the same answers show both', () => {
    expect(pairs(`<button aria-label={t(isOpen ? 'a.endOf' : 'a.openOf')}>{busy ? t('a.busy') : t(isOpen ? 'a.end' : 'a.open')}</button>`))
      .toEqual([['a.endOf', 'a.busy'], ['a.endOf', 'a.end'], ['a.openOf', 'a.busy'], ['a.openOf', 'a.open']])
  })
  it('leave out what nobody sees on the button, and what is no button', () => {
    expect(pairs(`<button aria-label={t('a.openOf')}><span className="sr-only">{t('a.hint')}</span><Icon aria-label={t('a.end')} title={t('a.end')} /></button>`)).toEqual([])
    expect(pairs(`<section aria-label={t('a.openOf')}>{t('a.open')}</section>`)).toEqual([])
    expect(pairs('const x = <button aria-label={t(`${unknown}.endOf`)}>{t(\'a.end\')}</button>')).toEqual([])
  })
})

describe('a translation of a name', () => {
  const names = shownBeside(ENGLISH, [['a.endOf', 'a.end'], ['a.endOf', 'a.busy'], ['a.openOf', 'a.open'], ['a.moreOf', 'a.more']])
  it('counts where the English name holds the English words', () => {
    expect([...names].map(([name, shown]) => [name, [...shown]])).toEqual([['a.endOf', ['a.end']], ['a.openOf', ['a.open']], ['a.moreOf_one', ['a.more_one']], ['a.moreOf_other', ['a.more_other']]])
  })
  it('holds the words as they stand on the button', () => {
    const german = { 'a.end': 'Beenden', 'a.open': 'Öffnen', 'a.more_one': '+{{count}} weitere', 'a.more_other': '+{{count}} weitere' }
    expect(nameProblem(names, 'a.endOf', 'Ende: {{name}}', german)).toContain('"Beenden"')
    expect(nameProblem(names, 'a.endOf', 'Beenden: {{name}}', german)).toBeNull()
    expect(nameProblem(names, 'a.openOf', '{{name}} öffnen', german)).toBeNull()
    expect(nameProblem(names, 'a.moreOf_one', '{{count}} weitere Datei', german)).toBeNull()
    expect(nameProblem(names, 'a.moreOf_other', '{{count}} Dateien mehr', german)).toContain('weitere')
    // French has a form that English does not have
    expect(nameProblem(names, 'a.moreOf_many', '{{count}} fichiers', { 'a.more_many': '+{{count}} de plus' })).toContain('de plus')
    // nothing to hold it to: the button shows English
    expect(nameProblem(names, 'a.endOf', 'Ende: {{name}}', {})).toBeNull()
    expect(nameProblem(names, 'a.hint', 'Irgendetwas', german)).toBeNull()
  })
  it('is compared as it is heard: without marks, tags and capitals, in every script', () => {
    expect(holds('打开预览：{{title}}', '打开预览')).toBe(true)
    expect(holds('打开 {{title}} 的预览', '打开预览')).toBe(false)
    expect(holds('<b>Tout accepter</b> : les modifications', 'tout accepter…')).toBe(true)
    expect(holds('再サインイン', '再サインイン')).toBe(true)
    expect(holds('{{person}} の {{name}} を終了', '終了')).toBe(true)
  })
  it('holds whole words: somebody who says "Ende" does not reach "beenden"', () => {
    expect(holds('{{name}} beenden', 'Ende')).toBe(false)
    expect(holds('{{name}} beenden', 'Beenden')).toBe(true)
    expect(holds('Fincas: {{name}}', 'Fin')).toBe(false)
    expect(holds('Fincas y fin de {{name}}', 'Fin')).toBe(true)
    // a value stands right beside the words
    expect(holds('{{count}}x öffnen', '{{count}}')).toBe(true)
    expect(holds('irgendetwas', '…')).toBe(true)
  })
  it('is a mistake of the language when it does not, and the check names the button', () => {
    const german: Messages = { 'a.end': 'Beenden', 'a.endOf': 'Ende: {{name}}' }
    const madeFrom = new MadeFrom({})
    for (const item of itemsOf(ENGLISH, ['a.end', 'a.endOf'])) madeFrom.set('de', item.key, hashOf(item))
    expect(checkLanguage('de', ENGLISH, german, madeFrom, ['a.end', 'a.endOf'], names).mistakes).toEqual([expect.stringMatching(/^de: a\.endOf: .*"Beenden"/)])
    expect(checkLanguage('de', ENGLISH, { ...german, 'a.endOf': 'Beenden: {{name}}' }, madeFrom, ['a.end', 'a.endOf'], names).mistakes).toEqual([])
  })
})
