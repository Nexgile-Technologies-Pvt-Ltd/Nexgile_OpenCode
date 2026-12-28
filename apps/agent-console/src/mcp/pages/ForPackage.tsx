/** One tool, text or prompt in the form in which a package names it, to be copied. A prompt first asks which of its values are always the same. */
import { useState } from 'react'
import type { CallInput } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import type { Kind, Offer } from '../words.ts'
import { PackageDialog } from './PackageDialog.tsx'

export interface ForWhat {
  kind: Kind
  name: string
}
type Asked = CallInput<'mcp_servers.for_package'>['body']

export function ForPackage({ area, connection, what: { kind, name }, prompt, close }: { area: string; connection: string; what: ForWhat; prompt: Offer['prompts'][number] | null; close(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [fixed, setFixed] = useState<Readonly<Record<string, string>>>({})
  const body: Asked = kind === 'tools' ? { tool: name } : kind === 'texts' ? { text: name } : { prompt: name, fixed: Object.fromEntries(Object.entries(fixed).filter(([, value]) => value !== '')) }
  return (
    <PackageDialog
      title={t('mcp.package.of', { name: visible(prompt?.title ?? name) })}
      about={t(`mcp.package.${kind}`)}
      ask={(options) => client('mcp_servers.for_package', { params: { area, connection }, body }, options)}
      first={
        prompt !== null && prompt.values.length > 0 && (
          <>
            <p className="text-label font-medium">{t('mcp.package.values')}</p>
            {prompt.values.map((value) => (
              <label key={value} className="block text-label">
                <span className="mb-1 block wrap-anywhere">{visible(value)}</span>
                <input type="text" maxLength={10_000} value={fixed[value] ?? ''} onChange={(event) => setFixed({ ...fixed, [value]: event.target.value })} className={FIELD} />
              </label>
            ))}
          </>
        )
      }
      close={close}
    />
  )
}
