/** The form of everything that the examples have, as HTML: every control has a name for people, and nobody sees a key instead of a word. */
import { expect, spyOn, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { edit } from '@nexgile/agent-spec/edit'
import { formAt } from '@nexgile/agent-spec/forms'
import { partOfPath, type Json } from '@nexgile/agent-spec/schema'
import { lookAt } from '@nexgile/agent-spec/files'
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '@nexgile/agent-picture'
import { example } from '../../edit/__tests__/examples'
import { FieldForm } from '../FieldForm'
import { FileDeskContext, type FileDesk } from '../../given/kept-files'
import { takenText, withLastBreak } from '../inputs'

setupI18n()

test.each(['refund', 'credit', 'everything', 'offer', 'bulk-order', 'targets'] as const)('the forms of "%s"', (name) => {
  const said: unknown[][] = []
  const watch = spyOn(console, 'error').mockImplementation((...words: unknown[]) => { said.push(words) })
  const files = example(name)
  const places = [...files.keys()].flatMap((file) => {
    const place = partOfPath(file)
    if (!place) return []
    const steps = place.part === 'workflows' ? pictureOf(file, lookAt(files, file)?.value).steps.map(({ path }) => path) : []
    return [{ file, part: place.part, path: [] as (string | number)[] }, ...steps.map((path) => ({ file, part: place.part, path }))]
  })
  try {
    for (const { file, part, path } of places) {
      const where = `${file} ${path.join('.')}`
      const field = formAt(files, file, path)!
      const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><FieldForm field={field} title={file} files={files} file={file} part={part} disabled={false} onSet={() => {}} onOpen={() => {}} onNew={() => {}} /></I18nextProvider>)
      const ids = [...html.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id!)
      expect([where, new Set(ids).size]).toEqual([where, ids.length])
      const labels = new Set([...html.matchAll(/<label[^>]* for="([^"]*)"/g)].map(([, id]) => id!))
      for (const [control] of html.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
        const id = / id="([^"]*)"/.exec(control)?.[1] ?? ''
        expect({ where, control, named: labels.has(id) || / aria-label(ledby)?="[^"]+"/.test(control) }).toMatchObject({ named: true })
      }
      for (const [, id] of html.matchAll(/aria-(?:labelledby|describedby)="([^"]*)"/g)) for (const one of id!.split(' ')) expect({ where, one, there: ids.includes(one) }).toMatchObject({ there: true })
      // a text that somebody wrote can hold {{places}} itself, and what the format says about one shows how it looks
      expect([where, /studio\.form\.[a-z]|\{\{/i.exec(html.replace(/(<textarea\b[^>]*>)[^<]*|\bvalue="[^"]*"/g, '$1').replaceAll('{{invoice.number}}', ''))?.[0]]).toEqual([where, undefined])
    }
    expect(places.length).toBeGreaterThan(name === 'bulk-order' ? 4 : name === 'targets' ? 13 : 15)
    expect(said).toEqual([])
  } finally {
    watch.mockRestore()
  }
})

/** A form of the refund example, with these sentences of the check. */
const htmlOf = (file: string, path: (string | number)[], problems: Record<string, string> = {}, files = example('refund'), groupsOn: GroupsOn = new Set()) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><FieldForm field={formAt(files, file, path)!} title={file} files={files} file={file} part={partOfPath(file)!.part} groupsOn={groupsOn} disabled={false} onSet={() => {}} problemAt={(at) => problems[at.join('.')] ?? null} /></I18nextProvider>)
const FLOW = 'workflows/refund.yaml'
const changed = (path: (string | number)[], value: string) => {
  const done = edit(example('refund'), { do: 'setField', file: FLOW, step: 'invoice', path, value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}

test('a field whose form is one word stays on the page, so that another one can be chosen', () => {
  const html = htmlOf(FLOW, ['steps', 1], {}, changed(['on_failure'], 'stop'))
  expect(/data-field="on_failure".*?<option value="(\w+)" selected/.exec(html)?.[1]).toBe('stop')
  // The kind of a step in a list of kinds is another thing: the one word that its group rests on is not asked for again
  expect(htmlOf('ontology/actions/book-refund.yaml', ['approval'], {})).toContain('data-field="by"')
})

test('somebody outside the company is called by their name or their address, and not by a value that only the run has', () => {
  const headings = (people: Json) => {
    const files = example('offer')
    const [step] = pictureOf('workflows/offer.yaml', lookAt(files, 'workflows/offer.yaml')?.value).steps.filter(({ value }) => (value as { outside?: unknown }).outside !== undefined)
    const done = edit(files, { do: 'setField', file: 'workflows/offer.yaml', step: String(step!.id), path: ['outside', 'people'], value: people })
    if (!done.ok) throw new Error(done.problem.message)
    const html = htmlOf('workflows/offer.yaml', step!.path as (string | number)[], {}, done.files)
    return [...html.matchAll(/data-entry="[^"]*people\.\d+".*?<span[^>]*>([^<]+)</g)].map(([, words]) => words)
  }
  expect(headings([{ email: 'bank@bank.example', name: 'Bank of the North' }, { email: 'partner@supplier.example' }, { email: '${steps.offer.output.contact}', name: '${steps.offer.output.contact_name}' }, {}])).toEqual(['Bank of the North', 'partner@supplier.example', 'Entry 3', 'Entry 4'])
})

test('what is missing is said once, and every other sentence of the check stands at its field', () => {
  const NAME = 'steps.1.read'
  const wrong = htmlOf(FLOW, ['steps', 1], { [NAME]: 'There is no read with this name.' })
  expect(wrong).toContain('There is no read with this name.')
  const gone = edit(example('refund'), { do: 'setField', file: FLOW, step: 'invoice', path: ['read'] })
  if (!gone.ok) throw new Error(gone.problem.message)
  const missing = htmlOf(FLOW, ['steps', 1], { [NAME]: 'The field "read" is missing.' }, gone.files)
  expect(missing).not.toContain('The field')
  // Whoever hears the page hears "Missing" with the field
  const [, described] = /data-field="read".*?<select[^>]* aria-describedby="([^"]*)"/.exec(missing)!
  expect(described!.split(' ').some((id) => missing.includes(`<span id="${id}"`) && new RegExp(`<span id="${id}"[^>]*>${i18n.t('studio.form.isMissing')}<`).test(missing))).toBe(true)
})

test('a value with fixed words can come from an earlier step, and one that does is no word', () => {
  const [DECIDE, STATUS]: [(string | number)[], string] = [['steps', 2], 'data-field="with.status"']
  const partOf = (html: string) => html.slice(html.indexOf(STATUS))
  const taken = partOf(htmlOf(FLOW, DECIDE))
  expect([/<textarea[^>]*>([^<]*)</.exec(taken)?.[1], /<select[^>]*data-value-choice/.test(taken)]).toEqual(['${steps.invoice.output.status}', true])
  const empty = edit(example('refund'), { do: 'setField', file: FLOW, step: 'decide', path: ['with', 'status'] })
  if (!empty.ok) throw new Error(empty.problem.message)
  const [words, values] = [...partOf(htmlOf(FLOW, DECIDE, {}, empty.files)).matchAll(/<select[^>]*>.*?<\/select>/g)].map(([select]) => select)
  expect([[...words!.matchAll(/<option value="(\w+)"/g)].map(([, word]) => word), values!.includes('data-value-choice')]).toEqual([['open', 'paid', 'refunded'], true])
})

test('a copy from Word or a PDF leaves the signs behind that nobody sees', () => {
  expect(takenText(' \ufeffBook a\u200b re\u00adfund\u200b ', 'Refund', 'line')).toBe('Book a refund')
  expect(takenText('One\u200b\nTwo \u2060\n', 'One\n', 'lines')).toBe('One\nTwo\n')
  expect(takenText('permit(principal,\u200b action, resource);\n', '', 'whole')).toBe('permit(principal, action, resource);\n')
  // letters and pictures that need such a sign keep it
  expect(takenText('👩‍👩‍👧 می‌خواهم', '', 'line')).toBe('👩‍👩‍👧 می‌خواهم')
})

test('several lines end with a line break, and one line keeps the end that it had', () => {
  expect([withLastBreak('', 'a\n'), withLastBreak('b', ''), withLastBreak('b', 'a'), withLastBreak('b', 'a\n'), withLastBreak('a\nb', '')]).toEqual(['', 'b', 'b', 'b\n', 'a\nb\n'])
})

test('the rows that have to come back are lines of a spreadsheet, and that nothing may be found is a tick of its own', () => {
  const FILE = 'tests/target-of-each-country.yaml'
  const rowsOf = (value?: unknown) => {
    const files = example('targets')
    const done = value === undefined ? { ok: true as const, files } : edit(files, { do: 'setField', file: FILE, path: ['talk', 0, 'answer', 'rows'], value: value as never })
    if (!done.ok) throw new Error(done.problem.message)
    const [, html = ''] = htmlOf(FILE, ['talk', 0, 'answer'], {}, done.files).split('data-field="rows"')
    const tick = /<input type="checkbox"[^>]*data-no-rows[^>]*>/.exec(html)?.[0] ?? ''
    return { text: /<textarea[^>]*>([^<]*)/.exec(html)?.[1], isTicked: tick.includes(' checked=""'), isOff: tick.includes(' disabled=""') }
  }
  expect(rowsOf()).toEqual({ text: 'DE,300.50\nAT,50', isTicked: false, isOff: true })
  expect(rowsOf([])).toEqual({ text: '', isTicked: true, isOff: false })
  expect(rowsOf([['a, "b"', null, true], [7]]).text).toBe('&quot;a, &quot;&quot;b&quot;&quot;&quot;,,true\n7')
})

test('a file in a test has its own field where files can be given, and shows as any other value where not', () => {
  const FILE = 'tests/a-photo.yaml'
  const files = new Map(example('everything')).set(FILE, new TextEncoder().encode('id: a-photo\ntitle: A photo\nagent: helper\ninput: { orderId: o-1, photo: { name: scan.pdf, text: Two lamps. } }\nexpect: { state: done }\n'))
  const desk: FileDesk = { kept: null, ofProject: () => [{ key: 'a', from: 'tests', title: 'Another one', file: { name: 'lamp.jpg' } }] }
  const show = (given: FileDesk | null, all: typeof files = files) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><FileDeskContext.Provider value={given}><FieldForm field={formAt(all, FILE, ['input'])!} title="Input" files={all} file={FILE} part="tests" disabled={false} onSet={() => {}} /></FileDeskContext.Provider></I18nextProvider>)
  const page = show(desk)
  expect(page).toMatch(/data-field="photo"[\s\S]*data-files-field="photo"[\s\S]*data-given-kind="made-up"/)
  expect(page).toContain('scan.pdf')
  // a package holds only texts
  expect(page).not.toContain('data-send-file')
  const label = /role="group" aria-labelledby="([^"]+)"[^>]*data-field="photo"/.exec(page)![1]
  expect(page).toContain(`id="${label}"`)
  const off = show(null)
  expect(off).not.toContain('data-files-field')
  expect(off).toContain('name: scan.pdf')
  // something that is no file stays as it is written, so that nobody loses it
  const odd = new Map(files).set(FILE, new TextEncoder().encode('id: a-photo\ntitle: A photo\nagent: helper\ninput: { orderId: o-1, photo: scan.pdf }\nexpect: { state: done }\n'))
  expect(show(desk, odd)).not.toContain('data-files-field')
  expect(show(desk, odd)).toContain('scan.pdf')
})

test('the rows of a file are offered as a result only where files are switched on, and what a file has already stays', () => {
  const offers = (hasFiles: boolean, files: ReturnType<typeof example>, flow: string, path: (string | number)[]) =>
    /<option value="rows_of"/.test(renderToStaticMarkup(<I18nextProvider i18n={i18n}><FieldForm field={formAt(files, flow, path)!} title="Results" files={files} file={flow} part="workflows" groupsOn={new Set(hasFiles ? ['fil'] : [])} asksWay disabled={false} onSet={() => {}} /></I18nextProvider>))
  expect([true, false].map((isOn) => offers(isOn, example('orders'), 'workflows/price-order.yaml', ['steps', 2, 'results', 'all']))).toEqual([true, false])
  expect(offers(false, example('bulk-order'), 'workflows/take-order.yaml', ['steps', 0, 'results', 'lines'])).toBe(true)
})

test('questions about tables are offered as a way to read only where they are switched on, and what a file has already stays', () => {
  const chosen = (hasQuestions: boolean, file: string) => {
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><FieldForm field={formAt(example('everything'), file, ['call'])!} title="Call" files={example('everything')} file={file} part="reads" groupsOn={new Set(hasQuestions ? ['dat'] : [])} asksWay disabled={false} onSet={() => {}} /></I18nextProvider>)
    return /<option value="question"( selected)?/.exec(html)?.[0] ?? null
  }
  expect([true, false].map((isOn) => chosen(isOn, 'ontology/reads/by-table.yaml'))).toEqual(['<option value="question"', null])
  expect(chosen(false, 'ontology/reads/by-question.yaml')).toStartWith('<option value="question"')
})

test('what comes with the ready connections is offered only where they are switched on, and what a file has already stays', () => {
  const offers = (html: string) => [html.includes('By what happens in another system'), html.includes('An action of a ready connection'), html.includes('As the ready connection knows it'), /<option value="app"/.test(html)]
  const places = [[FLOW, []], ['ontology/actions/book-refund.yaml', []], ['connections.yaml', ['connections', 'ledgerly']]] as const
  for (const isOn of [false, true]) {
    const all = places.map(([file, path]) => offers(htmlOf(file, [...path], {}, undefined, new Set(isOn ? ['cnx'] : []))))
    expect([isOn, [0, 1, 2, 3].map((at) => all.some((one) => one[at]))]).toEqual([isOn, [isOn, isOn, isOn, isOn]])
  }
  // a start that is there already keeps its word, and its fields stay
  const done = edit(example('refund'), { do: 'setField', file: FLOW, path: ['triggers'], value: [{ id: 'a', kind: 'app', connection: 'to-do', start: 'task-finished', version: '1' }] })
  if (!done.ok) throw new Error(done.problem.message)
  const html = htmlOf(FLOW, [], {}, done.files)
  expect([html.includes('By what happens in another system'), html.includes('data-add="app"'), html.includes('data-add="event"')]).toEqual([true, false, true])
})

test('a knowledge base is offered only where they are switched on, and a connection that leads to one keeps it', () => {
  const kinds = (files: ReturnType<typeof example> | undefined, hasBases: boolean) => /<option value="knowledge"/.test(htmlOf('connections.yaml', ['connections', 'ledgerly'], {}, files, new Set(hasBases ? ['kbs'] : [])))
  const done = edit(example('refund'), { do: 'setField', file: 'connections.yaml', path: ['connections', 'ledgerly'], value: { kind: 'knowledge', base: 'rules', access: 'itself' } })
  if (!done.ok) throw new Error(done.problem.message)
  expect([kinds(undefined, false), kinds(undefined, true), kinds(done.files, false)]).toEqual([false, true, true])
})
