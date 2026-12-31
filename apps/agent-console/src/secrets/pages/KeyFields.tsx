/** The fields for a key that steps encrypt and sign with: the Runtime makes one, which nobody ever sees, or somebody gives one, such as the half of a partner. */
import { useTexts } from '../../state/console.tsx'
import { Field } from '../../ui/PageField.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { type KeyDraft, kindsFor, type Use } from '../keys.ts'
import { VALUE, ValueFields } from './ValueFields.tsx'

interface KeyFieldsProps {
  use: Use
  draft: KeyDraft
  change(more: Partial<KeyDraft>): void
  value: string
  setValue(value: string): void
  wrong: ReadonlyMap<string, string>
  /** Somebody may give it later. */
  mayWait?: boolean
}

export function KeyFields({ use, draft, change, value, setValue, wrong, mayWait = false }: KeyFieldsProps) {
  const { t } = useTexts()
  const { way, kind, user, until } = draft
  const error = (field: string): string | null => wrong.get(field) ?? null
  return (
    <div className="space-y-4">
      <Segments label={t('secrets.key.where')} field="way" chosen={way} onChoose={(chosen) => change({ way: chosen })} options={[{ id: 'make', name: t('secrets.key.make') }, { id: 'give', name: t('secrets.key.give') }]} />
      {way === 'give' ? (
        <ValueFields label={t('secrets.key')} hint={t(mayWait ? 'secrets.key.give.later' : 'secrets.key.give.hint')} fields={null} isInFile given={{ [VALUE]: value }} change={(_, text) => setValue(text)} wrong={wrong} />
      ) : (
        <>
          <Field field="kind" label={t('secrets.key.kind')} hint={t(`secrets.key.kind.${kind}.hint`)} error={error('kind')}>
            {(given) => (
              <select {...given} value={kind} onChange={(event) => change({ kind: kindsFor(use).find((one) => one === event.target.value)! })}>
                {kindsFor(use).map((one) => (
                  <option key={one} value={one}>
                    {t(`secrets.key.kind.${one}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {kind === 'openpgp' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field field="user" label={t('secrets.key.user')} hint={t('secrets.key.user.hint')} error={error('user')}>
                {(given) => <input {...given} maxLength={200} autoComplete="off" spellCheck={false} value={user} onChange={(event) => change({ user: event.target.value })} />}
              </Field>
              <Field field="until" label={t('secrets.key.until')} hint={t('secrets.key.until.hint')} error={error('until')}>
                {(given) => <input {...given} type="date" value={until} onChange={(event) => change({ until: event.target.value })} />}
              </Field>
            </div>
          )}
        </>
      )}
    </div>
  )
}
