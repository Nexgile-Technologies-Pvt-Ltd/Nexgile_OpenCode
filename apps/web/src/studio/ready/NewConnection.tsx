/**
 * A new entry of `connections.yaml`: a system of the catalogue, a knowledge base of the area, or a system of the company's own, whose fields the
 * form asks for. Where only one kind of it fits, such as a base for a step that keeps a document, nothing else is offered.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SYSTEMS } from '@nexgile/agent-connectors/systems'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { ID_PATTERN, type Json } from '@nexgile/agent-spec/schema'
import { TextField } from '../../pages/page-parts'
import { NewThingDialog } from '../edit/NewThingDialog'
import { CONTROL } from '../form/inputs'

export interface NewConnectionProps {
  files: PackageFiles
  problem: string | null
  /** The only kind that fits at the field for which it is made. */
  kind?: string
  /** Knowledge bases are switched on. */
  hasBases: boolean
  /** `value`: what the entry says, or nothing for a system of the company's own. */
  onMake(id: string, title: string, value?: Json): void
  onClose(): void
}

const LABEL = 'text-label-sm font-medium text-foreground'
/** Beside the ids of the catalogue, which hold no such sign. */
const BASE = ':knowledge'

const KINDS = {
  app: 'studio.store.connection.app', git: 'studio.store.connection.git', knowledge: 'studio.store.connection.knowledge', sql: 'studio.store.connection.sql',
  web: 'studio.store.connection.web', worker: 'studio.store.connection.worker',
} as const

/** What the entry says, from what was chosen. Nothing for a system of the company's own: the form asks for all of it. */
export function entryOf(title: string, { app, base, access, kind }: { app: string; base: string; access: 'itself' | 'person'; kind?: string }): Json | undefined {
  if (app === BASE || kind === 'knowledge') return { title, kind: 'knowledge', base, access: 'itself' }
  if (app !== '') return { title, kind: 'app', app, access }
  return kind === undefined ? undefined : { title, kind }
}

export function NewConnection({ files, problem, kind, hasBases, onMake, onClose }: NewConnectionProps) {
  const { t } = useTranslation()
  const id = useId()
  const [app, setApp] = useState('')
  const [base, setBase] = useState('')
  const [access, setAccess] = useState<'itself' | 'person'>('itself')
  const system = SYSTEMS.find((one) => one.id === app)
  const hasPersons = system?.signIn.includes('person') === true
  const way = hasPersons ? access : 'itself'
  const isBase = kind === 'knowledge' || app === BASE
  const asksSystem = kind === undefined || kind === 'app'
  const lacksSystem = kind === 'app' && app === ''
  const word = kind !== undefined && Object.hasOwn(KINDS, kind) ? KINDS[kind as keyof typeof KINDS] : undefined
  const wrongBase = base.trim() === '' ? t('studio.ready.base.missing') : ID_PATTERN.test(base.trim()) ? null : t('studio.ready.base.wrong')
  return (
    <NewThingDialog
      part="connections" files={files} problem={problem} onClose={onClose} onMake={(name, title) => onMake(name, title, entryOf(title, { app, base: base.trim(), access: way, kind }))}
      heading={word && t('studio.edit.parts.add', { what: t(word) })} about={isBase ? t('studio.ready.base.about') : undefined}
      more={{
        isMissing: (isBase && wrongBase !== null) || lacksSystem,
        fields: (isAsked) => (
          <>
            {asksSystem && (
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-app`} className={LABEL}>{t('studio.ready.system')}</label>
                <select id={`${id}-app`} value={app} onChange={({ target }) => setApp(target.value)} aria-describedby={isAsked && lacksSystem ? `${id}-app-hint ${id}-app-missing` : `${id}-app-hint`} aria-invalid={(isAsked && lacksSystem) || undefined} className={`${CONTROL} h-9`} data-new-connection-app="">
                  {kind === 'app' ? <option value="" disabled>{t('studio.form.choose')}</option> : <option value="">{t('studio.ready.system.own')}</option>}
                  {kind === undefined && hasBases && <option value={BASE}>{t('studio.store.connection.knowledge')}</option>}
                  {SYSTEMS.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                </select>
                <p id={`${id}-app-hint`} className="text-label-sm text-secondary">{t('studio.ready.system.hint')}</p>
                {lacksSystem && isAsked && <p id={`${id}-app-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.ready.system.missing')}</p>}
              </div>
            )}
            {isBase && (
              <TextField
                id={`${id}-base`} label={t('studio.ready.base')} dir="ltr" value={base} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setBase(event.target.value)}
                hint={t('studio.ready.base.hint')} error={isAsked ? wrongBase : null} data-new-connection-base=""
              />
            )}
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
