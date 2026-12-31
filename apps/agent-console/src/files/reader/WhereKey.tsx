/** Where the key of an account at another company is: a secret of the area by its name, or a place in a key service. The key itself is typed on the page of the secrets. */
import { type AreaOfMe, isHere, maySee } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type KeyIn, KEY_SERVICES } from './draft.ts'
import type { Service } from './known.ts'

/** For what is no word of a language, such as an address or a name in a system. */
export const PLAIN = { spellCheck: false, autoComplete: 'off', autoCapitalize: 'none', dir: 'ltr' } as const

/** `keyIn` null: nobody has chosen yet. `keyAt`: the name of the secret, or its place there. */
export interface KeyDraft { keyIn: KeyIn | null; keyAt: string }
interface WhereKeyProps {
  area: AreaOfMe
  draft: KeyDraft
  /** `healed`: what was wrong with the field is not said any more. */
  set(next: KeyDraft, healed: 'key'): void
  error: string | null
  /** The page of the company on which somebody finds the key. */
  keyAt: string
  keyForm: Service['keyForm']
}

export function WhereKey({ area, draft: { keyIn, keyAt }, set, error, keyAt: where, keyForm }: WhereKeyProps) {
  const { t } = useTexts()
  const isPossible = isHere({ feature: 'connections' }, area) && maySee({ needs: 'secrets.choices' }, area.roles)
  const { data } = useAnswer('secrets.choices', { params: { area: area.id } }, { waits: !isPossible })
  const secrets = data?.secrets.filter(({ name, hasValue }) => hasValue || (keyIn === 'named' && name === keyAt)) ?? []
  const chosen = keyIn === null ? '' : keyIn === 'named' ? `named ${keyAt}` : keyIn
  const isElsewhere = keyIn !== null && keyIn !== 'named'
  return (
    <div className="space-y-4">
      <div>
        <Field field="key" label={t('reads.key')} hint={[t(secrets.length === 0 ? 'reads.key.hint.none' : 'reads.key.hint'), keyForm && t(`memoryService.key.${keyForm}`)].filter(Boolean).join(' ')} error={isElsewhere ? null : error}>
          {(shared) => (
            <select
              {...shared}
              aria-required
              value={chosen}
              onChange={({ target: { value } }) => set(value.startsWith('named ') ? { keyIn: 'named', keyAt: value.slice(6) } : { keyIn: value === '' ? null : (value as KeyIn), keyAt: '' }, 'key')}
            >
              <option value="">{t('reads.key.choose')}</option>
              {secrets.map(({ name, title }) => (
                <option key={name} value={`named ${name}`}>
                  {t('secrets.choice.shared', { name: visible(title ?? name) })}
                </option>
              ))}
              {KEY_SERVICES.map((one) => (
                <option key={one} value={one}>
                  {t(`memoryService.keyWay.${one}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Outside href={where}>{t('memoryService.key.where')}</Outside>
      </div>
      {isElsewhere && (
        <Field key={keyIn} field="keyAt" label={t('memoryService.place')} hint={t(keyIn === 'vault' ? 'memoryService.place.vault' : keyIn === 'google' ? 'memoryService.place.google' : 'memoryService.place.name')} error={error}>
          {(shared) => <input {...shared} {...PLAIN} value={keyAt} maxLength={1000} aria-required onChange={(event) => set({ keyIn, keyAt: event.target.value }, 'key')} />}
        </Field>
      )}
    </div>
  )
}

export const Outside = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-6 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
    {children}
  </a>
)
