/** What can be chosen for the address of a task (AUT-1): the fields a run gets, how a repeated message is told, and the signature. */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { TASK_START_LIMITS, type TaskAddress, type TaskOverview } from '@nexgile/platform-client'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { AgentsProblem } from '../agents/agents-errors'
import { Choices, FormDialog } from './parts'

interface DialogProps<T> {
  address: TaskAddress
  busy: boolean
  problem: AgentsProblem | null
  onSave(value: T): void
  onClose(): void
}

export function FieldsDialog({ overview, address, busy, problem, onSave, onClose }: DialogProps<string[] | null> & { overview: TaskOverview }) {
  const { t } = useTranslation()
  const { task, known } = overview
  const [which, setWhich] = useState<'all' | 'some'>(address.fields === null ? 'all' : 'some')
  const [chosen, setChosen] = useState<readonly string[]>(address.fields ?? [])
  const [typed, setTyped] = useState('')
  // the ones that the instructions name come always, so nobody can leave them out here
  const always = new Set(task.uses)
  const listed = [...new Set([...task.uses, ...known.map((f) => f.name), ...chosen])]
  const examples = new Map(known.map((f) => [f.name, f.example]))
  const name = typed.trim().replace(/^\{\{\s*event\.(.+?)\s*\}\}$/, '$1').replace(/^event\./, '')
  const isFull = chosen.length >= TASK_START_LIMITS.fields
  const add = () => {
    if (name && !isFull && !always.has(name)) setChosen((before) => (before.includes(name) ? before : [...before, name]))
    setTyped('')
  }
  return (
    <FormDialog
      name="fields"
      title={t('cloud.taskStarts.fields.title')}
      description={t('cloud.taskStarts.fields.text', { example: '{{event.title}}' })}
      saveLabel={t('cloud.taskStarts.save')}
      busyLabel={t('cloud.taskStarts.saving')}
      busy={busy}
      problem={problem}
      onSave={() => onSave(which === 'all' ? null : [...new Set([...chosen, ...(name && !always.has(name) && !isFull ? [name] : [])])])}
      onClose={onClose}
    >
      <Choices
        label={t('cloud.taskStarts.fields.which')}
        name="task-fields"
        value={which}
        onChange={(value) => setWhich(value)}
        options={[
          { value: 'all', label: t('cloud.taskStarts.fields.every'), hint: t('cloud.taskStarts.fields.everyHint') },
          { value: 'some', label: t('cloud.taskStarts.fields.some'), hint: t('cloud.taskStarts.fields.someHint') },
        ]}
      />
      {which === 'some' && (
        <div className="flex min-w-0 flex-col gap-3">
          {listed.length === 0 ? (
            <p className="text-label-sm text-secondary">{t('cloud.taskStarts.fields.noneKnown')}</p>
          ) : (
            <ul className="flex max-h-72 min-w-0 flex-col overflow-y-auto rounded-md inset-ring inset-ring-border" aria-label={t('cloud.taskStarts.fields.title')}>
              {listed.map((field) => {
                const isAlways = always.has(field)
                const isChosen = isAlways || chosen.includes(field)
                return (
                  <li key={field} className="flex min-w-0 items-center gap-2 border-b border-separator px-3 last:border-b-0">
                    <label className={`flex min-h-control min-w-0 flex-1 items-start gap-2.5 py-2 max-sm:min-h-11 ${isAlways ? '' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0 accent-[var(--accent)]"
                        checked={isChosen}
                        disabled={isAlways || (!isChosen && isFull)}
                        onChange={(event) => setChosen(event.target.checked ? [...chosen, field] : chosen.filter((one) => one !== field))}
                      />
                      <span className="min-w-0">
                        <code className="font-mono text-mono-ui text-foreground [overflow-wrap:anywhere]">{field}</code>
                        <span className="block text-label-sm text-secondary [overflow-wrap:anywhere]">
                          {isAlways ? t('cloud.taskStarts.fields.always') : examples.has(field) ? t('cloud.taskStarts.fields.example', { value: examples.get(field) }) : t('cloud.taskStarts.fields.notSeen')}
                        </span>
                      </span>
                    </label>
                    {!isAlways && isChosen && !examples.has(field) && (
                      <IconButton size="sm" icon={<X aria-hidden />} aria-label={t('cloud.taskStarts.fields.removeOf', { name: field })} onClick={() => setChosen(chosen.filter((one) => one !== field))} />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-48">
              <span className="mb-1.5 block text-label font-medium text-foreground">{t('cloud.taskStarts.fields.add')}</span>
              <Input
                value={typed}
                maxLength={TASK_START_LIMITS.fieldName + 12}
                placeholder={t('cloud.taskStarts.fields.addExample')}
                enterKeyHint="done"
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || !name) return
                  // Enter adds the name that stands here; on an empty field it saves, as everywhere
                  event.preventDefault()
                  add()
                }}
                data-task-field-name=""
              />
            </label>
            <Button type="button" variant="secondary" disabled={!name || isFull} onClick={add}>{t('cloud.taskStarts.fields.addButton')}</Button>
          </div>
          {isFull && <p className="text-label-sm text-secondary">{t('cloud.taskStarts.fields.full', { count: TASK_START_LIMITS.fields })}</p>}
        </div>
      )}
    </FormDialog>
  )
}

export function RepeatedDialog({ address, busy, problem, onSave, onClose }: DialogProps<TaskAddress['idFrom']>) {
  const { t } = useTranslation()
  const [where, setWhere] = useState<'usual' | 'header' | 'field'>(address.idFrom?.in ?? 'usual')
  const [name, setName] = useState(address.idFrom?.name ?? '')
  const input = (placeholder: string) => (
    <Input value={name} autoFocus maxLength={TASK_START_LIMITS.fieldName} placeholder={placeholder} aria-label={t(where === 'header' ? 'cloud.taskStarts.repeated.headerName' : 'cloud.taskStarts.repeated.fieldName')} onChange={(event) => setName(event.target.value)} data-task-id-name="" />
  )
  return (
    <FormDialog
      name="repeated"
      title={t('cloud.taskStarts.repeated.title')}
      description={t('cloud.taskStarts.repeated.text', { days: TASK_START_LIMITS.days })}
      saveLabel={t('cloud.taskStarts.save')}
      busyLabel={t('cloud.taskStarts.saving')}
      busy={busy}
      cannotSave={where !== 'usual' && name.trim() === ''}
      problem={problem}
      onSave={() => onSave(where === 'usual' ? null : { in: where, name: name.trim() })}
      onClose={onClose}
    >
      <Choices
        label={t('cloud.taskStarts.repeated.where')}
        name="task-id"
        value={where}
        onChange={(value) => setWhere(value)}
        options={[
          { value: 'usual', label: t('cloud.taskStarts.repeated.usualChoice'), hint: t('cloud.taskStarts.repeated.usualHint') },
          { value: 'header', label: t('cloud.taskStarts.repeated.header'), more: input('X-Request-Id') },
          { value: 'field', label: t('cloud.taskStarts.repeated.field'), hint: t('cloud.taskStarts.repeated.fieldHint'), more: input('build.id') },
        ]}
      />
    </FormDialog>
  )
}

/** What the platform takes as a secret (`UpdateTaskAddressBody`). */
const SECRET_MIN = 8
const SECRET_MAX = 200

export function SignatureDialog({ address, busy, problem, onSave, onClose }: DialogProps<'off' | 'new' | { secret: string }>) {
  const { t } = useTranslation()
  const [which, setWhich] = useState<'off' | 'new' | 'theirs'>(address.signature ? 'theirs' : 'new')
  const [secret, setSecret] = useState('')
  const typed = secret.trim()
  return (
    <FormDialog
      name="signature"
      title={t('cloud.taskStarts.signature.title')}
      description={t('cloud.taskStarts.signature.text')}
      saveLabel={t(which === 'new' ? 'cloud.taskStarts.signature.make' : 'cloud.taskStarts.save')}
      busyLabel={t('cloud.taskStarts.saving')}
      busy={busy}
      cannotSave={which === 'theirs' && (typed.length < SECRET_MIN || typed.length > SECRET_MAX)}
      problem={problem}
      onSave={() => onSave(which === 'theirs' ? { secret: typed } : which)}
      onClose={onClose}
    >
      <Choices
        label={t('cloud.taskStarts.signature.which')}
        name="task-signature"
        value={which}
        onChange={(value) => setWhich(value)}
        options={[
          { value: 'off', label: t('cloud.taskStarts.signature.off'), hint: t('cloud.taskStarts.signature.offHint') },
          { value: 'new', label: t('cloud.taskStarts.signature.new'), hint: t('cloud.taskStarts.signature.newHint') },
          {
            value: 'theirs',
            label: t('cloud.taskStarts.signature.theirs'),
            hint: t('cloud.taskStarts.signature.theirsHint'),
            more: (
              <>
                <Input type="password" {...KEY_FIELD} value={secret} aria-label={t('cloud.taskStarts.signature.secret')} onChange={(event) => setSecret(event.target.value)} data-is-secret="" data-task-secret-typed="" />
                <p className="mt-1 text-label-sm text-secondary">{t('cloud.taskStarts.signature.length', { min: SECRET_MIN, max: SECRET_MAX })}</p>
              </>
            ),
          },
        ]}
      />
      {address.signature && which !== 'off' && <p className="text-label-sm text-secondary">{t('cloud.taskStarts.signature.replaces')}</p>}
    </FormDialog>
  )
}
