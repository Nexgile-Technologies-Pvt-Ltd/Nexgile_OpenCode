/** What a program sends to do the same as the form: the file first, and then the start that names it. */
import { Fragment, useId } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { addressOf, type Answer } from '../../api/client.ts'
import type { Chosen } from '../../choices/chosen.ts'
import { useConsole } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { exampleOf, takesFiles } from '../input.ts'

/** `{"item": "6204", "urgent": True}` */
function python(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(python).join(', ')}]`
  if (typeof value === 'object' && value !== null) return `{${Object.entries(value).map(([name, one]) => `${JSON.stringify(name)}: ${python(one)}`).join(', ')}}`
  return value === true ? 'True' : value === false ? 'False' : value === null || value === undefined ? 'None' : JSON.stringify(value)
}

/** `chosen`: what stands in the form now, for the names behind which the area has several connections. */
export function ForProgram({ area, form: { workflow, input, files, connections }, chosen }: { area: string; form: Answer<'starts.form'>; chosen: Chosen }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const schema = input as unknown as ObjectData
  const choices = Object.fromEntries(connections.flatMap(({ name, choices }) => {
    const key = chosen[name] ?? choices.find(({ isForYou }) => isForYou)?.key
    return key === undefined ? [] : [[name, key]]
  }))
  const body = { input: exampleOf(schema), ...(connections.length > 0 && { connections: choices }) }
  const code = [
    // in one line of Python it is easy to see what the choice adds
    ...(connections.length > 0 ? [`${area.replaceAll('-', '_')}.start(${JSON.stringify(workflow)}, ${python(body.input)},`, `  connections=${python(choices)})`, ''] : []),
    ...(files !== null && takesFiles(schema) ? [`POST ${address.base}${addressOf('files.begin', { area }, { name: 'invoice.pdf' })}`, '  → { "id": "file-…" }', ''] : []),
    `POST ${address.base}${addressOf('runs.start', { area, workflow })}`,
    JSON.stringify(body, null, 2),
  ].join('\n')
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2 rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {t('starts.program.title')}
      </h2>
      <pre tabIndex={0} role="region" aria-label={t('starts.program.code')} className="max-h-96 overflow-auto rounded-md bg-sunken p-3 font-mono text-mono-ui break-words whitespace-pre-wrap">
        {/* a long address breaks behind a slash, and not in the middle of a word */}
        {visible(code).split('/').map((part, index) => (
          <Fragment key={index}>
            {index > 0 && '/'}
            <wbr />
            {part}
          </Fragment>
        ))}
      </pre>
      {connections.length > 0 && <p className="text-label break-words text-secondary">{t('starts.program.choices')}</p>}
      {files !== null && takesFiles(schema) && <p className="text-label break-words text-secondary">{t('starts.program.about')}</p>}
    </section>
  )
}
