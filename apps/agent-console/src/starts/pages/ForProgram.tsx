/** What a program sends to do the same as the form: the file first, and then the start that names it. */
import { Fragment, useId } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { addressOf, type Answer } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { exampleOf } from '../input.ts'

export function ForProgram({ area, form: { workflow, input } }: { area: string; form: Answer<'starts.form'> }) {
  const { address, texts: { t } } = useConsole()
  const id = useId()
  const code = [
    `POST ${address.base}${addressOf('files.begin', { area }, { name: 'invoice.pdf' })}`,
    '  → { "id": "file-…" }',
    '',
    `POST ${address.base}${addressOf('runs.start', { area, workflow })}`,
    JSON.stringify({ input: exampleOf(input as unknown as ObjectData) }, null, 2),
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
      <p className="text-label break-words text-secondary">{t('starts.program.about')}</p>
    </section>
  )
}
