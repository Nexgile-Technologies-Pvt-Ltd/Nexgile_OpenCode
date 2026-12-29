/** The model that made the vectors of an index of the company: the one of this area, or another one, which somebody names as the settings of the models do. */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import type { AboutIndex } from '../index-form.ts'
import type { IndexNow } from '../index-names.ts'

type Model = AboutIndex['model']
interface ModelOfVectorsProps {
  models: IndexNow['models']
  model: Model
  /** So many numbers it gives, as the last test heard it. */
  size: number | null
  wrong: ReadonlyMap<string, ReactNode>
  set(place: string, model: Model): void
}

const OTHER = 'other'

/** `api.example.com/text-embedding:1536`: the Runtime names a model with the place where it runs, and with the numbers that it was asked for. */
export function partsOfName(name: string): [name: string, numbers: number | null] {
  const [, said, numbers] = /^(?:[^/\s]+\/)?(.+?)(?::(\d+|usual))?$/.exec(name) ?? []
  return [said ?? name, numbers === undefined || numbers === 'usual' ? null : Number(numbers)]
}

export function ModelOfVectors({ models, model, size, wrong, set }: ModelOfVectorsProps) {
  const { t, language } = useTexts()
  const mine = ((): string => {
    if (models.area === null) return t('bases.index.model.none')
    const [name, numbers] = partsOfName(models.area)
    const its = model === null && size !== null ? size : numbers
    return its === null ? visible(name) : t('bases.index.model.size', { model: visible(name), numbers: new Intl.NumberFormat(language).format(its) })
  })()
  const change = (place: string, next: Partial<NonNullable<Model>>): void => set(place, { ...model!, ...next })
  return (
    <>
      <Field field="model" label={t('bases.index.model')} error={wrong.get('model') ?? null}>
        {(given) => (
          <select {...given} value={model === null ? '' : OTHER} onChange={(event) => set('model', event.target.value === OTHER ? { connection: models.connections[0] ?? '', model: '', dimensions: '' } : null)}>
            <option value="">{mine}</option>
            {(models.connections.length > 0 || model !== null) && <option value={OTHER}>{t('bases.index.model.other')}</option>}
          </select>
        )}
      </Field>
      {model !== null && (
        <>
          <Field field="model.connection" label={t('bases.index.model.connection')} error={wrong.get('model.connection') ?? null}>
            {(given) => (
              <select {...given} value={model.connection} onChange={(event) => change('model.connection', { connection: event.target.value })}>
                {[...new Set([...models.connections, model.connection])].map((one) => (
                  <option key={one} value={one}>
                    {visible(one)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field field="model.model" label={t('bases.index.model.name')} error={wrong.get('model.model') ?? null}>
            {(given) => <input {...given} value={model.model} maxLength={200} spellCheck={false} autoComplete="off" autoCapitalize="none" onChange={(event) => change('model.model', { model: event.target.value })} />}
          </Field>
          <Field field="model.dimensions" label={t('bases.index.model.numbers')} hint={t('bases.index.model.numbers.hint')} error={wrong.get('model.dimensions') ?? null}>
            {(given) => <input {...given} value={model.dimensions} maxLength={5} inputMode="numeric" autoComplete="off" onChange={(event) => change('model.dimensions', { dimensions: event.target.value })} />}
          </Field>
        </>
      )}
    </>
  )
}
