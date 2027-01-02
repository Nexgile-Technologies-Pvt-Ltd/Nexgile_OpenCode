/** The email of a question and of an approval in the forms of Studio (FLW-9): how it looks to who reads it, and what shows while the group is off. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { partOfPath, type Approval, type StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '@nexgile/agent-picture'
import { contextOf, rowsOf, whatWords } from '../../canvas/facts'
import { approvalWords } from '../../words'
import { isAboutMail, MailPreview } from '../MailPreview'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const offer = example('offer')
const OFFER = 'workflows/offer.yaml'
const PUBLISH = 'ontology/actions/publish-report.yaml'
const ASK: StepPath = ['steps', 1]
const after = (files: PackageFiles, command: Command): PackageFiles => {
  const done = edit(files, command)
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const without = (file: string, path: StepPath, files = offer) => after(files, { do: 'setField', file, path })
const set = (file: string, path: StepPath, value: Extract<Command, { do: 'setField' }>['value'], files = offer) => after(files, { do: 'setField', file, path, value })
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/[\s  ]+/g, ' ')

const previewOf = (files: PackageFiles, file: string, path: StepPath) => textOf(renderToStaticMarkup(<I18nextProvider i18n={i18n}><MailPreview model={readPackage(files).package.model} file={file} path={path} /></I18nextProvider>))
const formOf = (files: PackageFiles, file: string, path: StepPath, hasMails: boolean) => {
  const editing = { files, model: readPackage(files).package.model, findings: [], isLocked: false, others: { ask: () => {} }, groupsOn: new Set(hasMails ? ['flw'] : []), run: () => null } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={path} title="a form" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}

describe('the preview', () => {
  test('is what a customer reads: the subject, the greeting, the text, the button and until when', () => {
    const text = previewOf(offer, OFFER, [...ASK, 'mail'])
    expect(text).toMatch(/Preview of the email English German To: \[contact\] Please look at our offer \[number\] until \w+day,? \d+ \w+ \d{4} Dear \[contact name\], we want to deliver order \[number\] in two parts: 12 pumps on /)
    expect(text).toMatch(/Open and answer Please answer on the page\. Nobody reads a reply to this email\. Only you can open this page, until .*\. You get a code by email first\. Do not pass this email on\. /)
    expect(text).toContain('Whoever looks after the Runtime can name an address at which somebody reads replies. Then the email names it.')
    expect(text).toContain('This email was sent by a program.')
    expect(text).toContain('The values are made up. The true ones come from the case. This email holds nothing that an area has to allow first.')
  })

  test('of an approval says what an area has to allow, and what the package does not name', () => {
    const german = without(PUBLISH, ['approval', 'mail', 'texts', 'en'])
    expect(previewOf(german, PUBLISH, ['approval', 'mail'])).toContain('This email holds amounts. An administrator has to allow that for the area.')
    const text = previewOf(without(PUBLISH, ['approval', 'mail', 'allow'], german), PUBLISH, ['approval', 'mail'])
    expect(text).toContain('This email holds amounts. Name that under “Values that may stand in the email”, or take it out.')
    expect(text).not.toContain('An administrator has to allow')
    // with one language there is nothing to choose
    expect(text).not.toContain('English')
  })

  test('with a rule has the lines with values, the own words of the button and of the no, and says how many more get one', () => {
    const suppliers = example('price-check')
    const FILE = 'workflows/price-check.yaml'
    const text = previewOf(suppliers, FILE, [...ASK, 'mail'])
    expect(text).toContain('To: offers@supplier-1.test, and 7 more people get their own Is this price right? Dear Supplier 1, Please check the new price, so that we can order. Price €1,234.50 Order [number] Yes, it is right No, something is wrong Please answer on the page. Nobody reads a reply to this email. Only you can open')
    expect(text).not.toContain('Open and answer')
    const two = set(FILE, [...ASK, 'outside'], { people: [{ email: 'a@supplier-1.test' }, { email: 'b@supplier-1.test' }] }, suppliers)
    expect(previewOf(two, FILE, [...ASK, 'mail'])).toContain('To: a@supplier-1.test, and one more person gets their own')
  })

  test('for people of the area has no greeting and no button', () => {
    const text = previewOf(offer, 'workflows/month-report.yaml', [...ASK, 'mail'])
    expect(text).toContain('To: the people of the area who are asked, with a link to the Console Please compare the report of [month] until')
    expect(text).not.toContain('Open and answer')
    expect(text).not.toContain('reads replies')
  })

  test('says that it comes back when the file cannot be read', () => {
    expect(previewOf(without(OFFER, [...ASK, 'mail', 'texts', 'en', 'text']), OFFER, [...ASK, 'mail'])).toContain('The preview comes back as soon as this file can be read.')
  })

  test('draws a sign of HTML in the words as a sign', () => {
    const files = set(OFFER, [...ASK, 'mail', 'texts', 'en', 'text'], '<img src=x onerror=alert(1)> & more')
    expect(renderToStaticMarkup(<I18nextProvider i18n={i18n}><MailPreview model={readPackage(files).package.model} file={OFFER} path={[...ASK, 'mail']} /></I18nextProvider>)).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; more')
  })
})

describe('the fields', () => {
  const [ofStep, ofAction] = [[...ASK, 'mail'], ['approval', 'mail']] as StepPath[]
  const plain = without(OFFER, ofStep!, without(OFFER, [...ASK, 'outside']))
  const asked = without(PUBLISH, ofAction!, without(PUBLISH, ['approval', 'outside']))
  const whole: StepPath = []

  test('are offered where the group is on, and not where it is off', () => {
    for (const [files, file, path] of [[plain, OFFER, ASK], [asked, PUBLISH, whole]] as const) {
      const [on, off] = [formOf(files, file, path, true), formOf(files, file, path, false)]
      for (const name of ['mail', 'outside', 'clock', 'never_by', ...(path === whole ? ['in_parts', 'as_before'] : [])]) expect([on.includes(`data-more-field="${name}"`), off.includes(`data-more-field="${name}"`)]).toEqual([true, false])
      expect(on).not.toContain('data-mail-preview')
      // nothing else of the form is another one
      expect(off).toBe(on.replaceAll(/<button[^>]*data-more-field="(?:mail|outside|clock|never_by|in_parts|as_before|changed_since|same|may_differ)".*?<\/button>/g, ''))
    }
  })

  test('show what a package has where the group is off too, because it holds', () => {
    for (const [file, path] of [[OFFER, ASK], [PUBLISH, whole]] as const) {
      const [on, off] = [formOf(offer, file, path, true), formOf(offer, file, path, false)]
      expect(on.match(/data-mail-preview/g)).toHaveLength(1)
      expect(off).not.toContain('data-mail-preview')
      for (const label of ['Email in your own words', 'People outside the company who may answer']) expect(textOf(off)).toContain(label)
    }
  })

  test('are only those of the format: an input can have a field with the same name', () => {
    const [part, own] = [partOfPath(OFFER)!.part, ASK]
    expect([isAboutMail(part, [...own, 'mail'], own), isAboutMail(part, [...own, 'outside'], own), isAboutMail('actions', ['approval', 'outside'], [])]).toEqual([true, true, true])
    for (const path of [['input', 'properties', 'mail'], [...own, 'mail', 'texts'], ['mail']] as StepPath[]) expect([isAboutMail(part, path, []), isAboutMail(part, path, own)]).toEqual([false, false])
    expect(isAboutMail('actions', ['input', 'properties', 'mail'], [])).toBe(false)
  })
})

describe('in words', () => {
  const { model } = readPackage(offer).package
  const picture = pictureOf(OFFER, model.workflows.offer as never, [])
  const context = contextOf(i18n.t, model, picture, offer)
  const ask = picture.steps.find(({ id }) => id === 'ask-customer')!

  test('a card says that somebody outside is asked too', () => expect(whatWords(context, ask)).toBe('Asks sales-lead and somebody outside the company. Time to answer: 48 hours.'))

  test('the side page says who, and what the email is called', () => {
    const rows = Object.fromEntries(rowsOf(context, ask).map(({ label, text }) => [label, text]))
    expect(rows['Outside the company']).toEqual([expect.stringMatching(/contact.*\(.*contact.*\)/)])
    expect(rows.Email).toEqual([
      expect.stringMatching(/^Subject in English: Please look at our offer/), expect.stringMatching(/^Text in English: we want to deliver/), expect.stringMatching(/^On the page behind the code, in English: We want/),
      expect.stringMatching(/^Subject in German: Bitte sehen Sie sich/), expect.stringMatching(/^Text in German: wir möchten/), expect.stringMatching(/^On the page behind the code, in German: Wir möchten/),
      'The field “answer” in German: Ihre Antwort, “Ja, das ist in Ordnung” for yes, and “Nein” for no', expect.stringMatching(/^The field “note” in German: Was möchten Sie uns sagen\?/),
    ])
    // no value stands there as it is in the file
    expect(Object.values(rows).flat().join()).not.toMatch(/[{}]/)
  })

  test('an approval says it for one yes and for two', () => {
    const approval = model.actions['publish-report']!.approval as Extract<Approval, { by: string }>
    expect(approvalWords(i18n.t, approval)).toEqual([
      'Two people always have to say yes. One may be outside the company, the other has the role finance-lead.', expect.stringContaining('finance-head is asked too'), 'Asked outside the company: Audit Office (audit@auditor.test), in German.', expect.stringMatching(/^They may open .*report.*\.$/),
    ])
    const one = { ...approval, people: 1 as const }
    expect(approvalWords(i18n.t, one)[0]).toBe('finance-lead, or somebody outside the company, always has to say yes.')
    expect(approvalWords(i18n.t, { ...approval, when: '${input.approvals} > 100' })[0]).toMatch(/^Two people have to say yes when .*\. One may be outside the company, the other has the role finance-lead\.$/)
    const { outside: _, ...ours } = approval
    expect(approvalWords(i18n.t, ours)).toHaveLength(2)
  })
})
