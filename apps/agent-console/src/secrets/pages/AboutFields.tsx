/** The fields for what stands about a secret: its name, what it is for, who looks after it, where it lies and until when it should be renewed. */
import type { Answer } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Draft, nameOfDraft } from '../draft.ts'
import type { Use } from '../keys.ts'
import { type PlaceKind, roleWord } from '../words.ts'

/** The steps with a real account stand in #2113. */
const KEY_SERVICES: ReadonlySet<PlaceKind> = new Set(['vault', 'aws', 'azure', 'google'])

interface AboutFieldsProps {
  draft: Draft
  change(more: Partial<Draft>): void
  wrong: ReadonlyMap<string, string>
  /** Undefined: the answer is on its way. */
  choices: Answer<'secrets.choices'> | undefined
  /** It has a short name already, and settings name it by that one. */
  isNew: boolean
  /** Where it lies is no question here: it was given here already, and stays. */
  hasPlace?: boolean
  /** What it can be for, where steps can have a key. One that is there already and signs in somewhere stays what it is. */
  uses?: readonly Use[] | undefined
}

export function AboutFields({ draft, change, wrong, choices, isNew, hasPlace = true, uses }: AboutFieldsProps) {
  const { t } = useTexts()
  const places = choices?.places ?? []
  const names = places.find(({ kind }) => kind === draft.place)?.names ?? []
  // one that the settings file has closed again since stays what it is until somebody chooses another one
  const kinds: PlaceKind[] = [...new Set<PlaceKind>(['stored', ...places.map(({ kind }) => kind), draft.place])]
  const roles = [...new Set([...(choices?.roles ?? []), ...(draft.owner === '' ? [] : [draft.owner])])]
  const error = (field: string): string | null => wrong.get(field) ?? null
  return (
    <>
      <Field field="title" label={t('secrets.name')} error={error('title')}>
        {(given) => <input {...given} maxLength={200} autoComplete="off" value={draft.title} onChange={(event) => change({ title: event.target.value })} />}
      </Field>
      {isNew && (
        <Field field="name" label={t('secrets.shortName')} hint={t('secrets.shortName.hint')} error={error('name')}>
          {(given) => <input {...given} maxLength={63} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" value={nameOfDraft(draft)} onChange={(event) => change({ name: event.target.value })} className={`${given.className} font-mono text-mono-ui`} />}
        </Field>
      )}
      <Field field="about" label={t('secrets.what')} error={error('about')}>
        {(given) => <input {...given} maxLength={1000} autoComplete="off" value={draft.about} onChange={(event) => change({ about: event.target.value })} />}
      </Field>
      {uses && (
        <Field field="purposes" label={t('secrets.for')} hint={draft.use === '' ? undefined : t(draft.use === 'files' ? 'secrets.for.files.hint' : 'secrets.for.hint')} error={error('purposes')}>
          {(given) => (
            <select {...given} value={draft.use} onChange={(event) => change({ use: uses.find((use) => use === event.target.value)! })}>
              {uses.map((use) => (
                <option key={use} value={use}>
                  {t(`secrets.for.${use || 'none'}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field field="owner" label={t('secrets.owner')} hint={t('secrets.owner.hint')} error={error('owner')}>
          {(given) => (
            <select {...given} value={draft.owner} onChange={(event) => change({ owner: event.target.value })}>
              <option value="">{t('secrets.owner.nobody')}</option>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {roleWord(t, role)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="renewBy" label={t('secrets.renewBy')} hint={t('secrets.until.hint')} error={error('renewBy')}>
          {(given) => <input {...given} type="date" value={draft.renewBy} onChange={(event) => change({ renewBy: event.target.value })} />}
        </Field>
      </div>
      {hasPlace && kinds.length > 1 && (
        <Field field="place" label={t('secrets.place')} hint={KEY_SERVICES.has(draft.place) ? t('secrets.place.madeUp') : undefined} error={error('place')}>
          {(given) => (
            <select {...given} value={draft.place} onChange={(event) => change({ place: kinds.find((kind) => kind === event.target.value)! })}>
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`secrets.place.${kind}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {hasPlace && draft.place !== 'stored' && (
        <Field field="reference" label={t('secrets.reference')} hint={names.length === 0 ? undefined : t('secrets.reference.open', { names: names.map(visible).join(', ') })} error={error('reference')}>
          {(given) => <input {...given} maxLength={1000} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" value={draft.reference} onChange={(event) => change({ reference: event.target.value })} />}
        </Field>
      )}
    </>
  )
}
