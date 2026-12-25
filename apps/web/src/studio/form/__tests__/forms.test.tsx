/** The form of everything that the examples have, as HTML: every control has a name for people, and nobody sees a key instead of a word. */
import { expect, spyOn, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { formAt } from '@nexgile/agent-spec/forms'
import { partOfPath } from '@nexgile/agent-spec/schema'
import { lookAt } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '../../canvas/picture'
import { example } from '../../edit/__tests__/examples'
import { FieldForm } from '../FieldForm'

setupI18n()

test.each(['refund', 'credit', 'everything'] as const)('the forms of "%s"', (name) => {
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
      expect([where, /studio\.form\.[a-z]|\{\{/i.exec(html)?.[0]]).toEqual([where, undefined])
    }
    expect(places.length).toBeGreaterThan(15)
    expect(said).toEqual([])
  } finally {
    watch.mockRestore()
  }
})
