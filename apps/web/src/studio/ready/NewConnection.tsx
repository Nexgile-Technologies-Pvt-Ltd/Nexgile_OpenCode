/** A new entry of `connections.yaml`: a system of the catalogue, or one of the company's own, whose fields the form asks for. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { NewThingDialog } from '../edit/NewThingDialog'
import { CONTROL } from '../form/inputs'

export interface NewConnectionProps {
  files: PackageFiles
  problem: string | null
  /** `value`: what the entry says, or nothing for a system of the company's own. */
  onMake(id: string, title: string, value?: Json): void
  onClose(): void
}

const LABEL = 'text-label-sm font-medium text-foreground'

export function NewConnection({ files, problem, onMake, onClose }: NewConnectionProps) {
  const { t } = useTranslation()
  const id = useId()
  const [app, setApp] = useState('')
  const [access, setAccess] = useState<'itself' | 'person'>('itself')
  const system = SUMMARIES.find((one) => one.id === app)
  const hasPersons = system?.signIn.includes('person') === true
  const way = hasPersons ? access : 'itself'
  return (
    <NewThingDialog
      part="connections" files={files} problem={problem} onClose={onClose} onMake={(name, title) => onMake(name, title, system && { title, kind: 'app', app, access: way })}
      more={{
        isMissing: false,
        fields: () => (
          <>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-app`} className={LABEL}>{t('studio.ready.system')}</label>
              <select id={`${id}-app`} value={app} onChange={({ target }) => setApp(target.value)} aria-describedby={`${id}-app-hint`} className={`${CONTROL} h-9`} data-new-connection-app="">
                <option value="">{t('studio.ready.system.own')}</option>
                {SUMMARIES.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </select>
              <p id={`${id}-app-hint`} className="text-label-sm text-secondary">{t('studio.ready.system.hint')}</p>
            </div>
            {hasPersons && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-access`} className={LABEL}>{t('studio.ready.access')}</label>
                <select id={`${id}-access`} value={access} onChange={({ target }) => setAccess(target.value as typeof access)} className={`${CONTROL} h-9`} data-new-connection-access="">
                  <option value="itself">{t('studio.ready.access.itself')}</option>
                  <option value="person">{t('studio.ready.access.person')}</option>
                </select>
              </div>
            )}
          </>
        ),
      }}
    />
  )
}
