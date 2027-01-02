/** The fields of the company map and of Studio that take a number, each in its own form, for typed-numbers.browser.test.ts. What a form holds stands below it as JSON. */
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import i18next from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { KeyRuleFields } from '../../company-map/write/KeyRuleFields'
import { MissingFields } from '../../company-map/write/MissingFields'
import { ChoosePair } from '../../studio/changes/VersionList'
import type { Draft } from '../../studio/judges/fields'
import { JudgeForm } from '../../studio/judges/JudgeForm'
import { Look } from '../../studio/mail-designs/Look'
import { wrongIn, type Written } from '../../studio/mail-designs/use-design'
import { ConditionField, type Fields } from '../../studio/ontology/questions/form-parts'

function Held<T>({ name, first, children }: { name: string; first: T; children(value: T, set: (value: T) => void): ReactNode }) {
  const [value, set] = useState(first)
  return <section id={name}>{children(value, set)}<output>{JSON.stringify(value)}</output></section>
}
const PROGRAM: Draft = { title: 'Sums', scale: 'percent', good_from: 90, severity: { critical: 20, low: 89 }, code: { language: 'python', script: 'sums', limits: { seconds: 5 } } }
const MODEL: Draft = { title: 'Polite', question: 'Is it polite?', scale: 'percent', good_from: 90, examples: [{ answer: 'Hello', result: 95 }] }
const PICTURE = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOQr/L9DwADiAHmw1tgUgAAAABJRU5ErkJggg==', alt: 'Acme', width: 40 } as const
const DESIGN: Written = { title: 'Suppliers', design: { colours: { header: '#0b3d2e', button: '#1f7a4d' }, texts: { en: { header: 'Acme', footer: '' } }, logo: PICTURE } }

await i18next.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
createRoot(document.getElementById('root')!).render(
  <I18nextProvider i18n={i18next}>
    <Held<Draft> name="program" first={PROGRAM}>{(draft, onChange) => <JudgeForm {...{ draft, onChange }} isSent refused={new Map()} disabled={false} roles={[]} />}</Held>
    <Held<Draft> name="model" first={MODEL}>{(draft, onChange) => <JudgeForm {...{ draft, onChange }} isSent refused={new Map()} disabled={false} roles={[]} />}</Held>
    <Held<Fields | undefined> name="missing" first={{ beside: 5 }}>{(value, onChange) => <MissingFields {...{ value, onChange }} disabled={false} />}</Held>
    <Held<Fields> name="key" first={{ zeros: 10 }}>{(rule, onChange) => <KeyRuleFields {...{ rule, onChange }} isJoined={false} disabled={false} />}</Held>
    <Held name="condition" first="amount > 100">{(value, onChange) => <ConditionField {...{ value, onChange }} label="Which rows" name="where" disabled={false} columns={[{ name: 'amount', title: 'Amount', type: 'integer', choices: [], isPersonal: false, isGrouped: false }]} />}</Held>
    <Held<Written> name="design" first={DESIGN}>{(written, set) => <Look {...{ written }} change={(next) => set({ ...written, ...next })} wrong={wrongIn(written)} clean={null} fronts={[]} settingsHref="/" />}</Held>
    <Held<unknown> name="versions" first={null}>{(_, onCompare) => <ChoosePair newest={2000} pair={{ from: 1999, to: 2000 }} onCompare={onCompare} />}</Held>
  </I18nextProvider>,
)
