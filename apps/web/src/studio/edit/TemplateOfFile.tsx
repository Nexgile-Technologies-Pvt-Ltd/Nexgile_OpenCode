/** A template in the panel of its own: how to change it, and the places that it has. What fills them stands at each step and agent that takes it. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { wordsOf } from '@nexgile/agent-spec/files'
import { filePath, filesForTemplates } from '@nexgile/agent-spec/schema'
import { kindOfTemplate, NO_DATA, placesNeeded, templateIn } from '@nexgile/agent-spec/template-places'
import { InAndOut } from '../files/NoText'
import { howToChange, howUsed } from './TemplatePlaces'
import type { Editing } from './use-editing'

export function TemplateOfFile({ editing: { files, isLocked, run }, name }: { editing: Editing; name: string }) {
  const { t } = useTranslation()
  const file = filePath('templates', name)
  const bytes = files.get(file)
  const places = useMemo(() => {
    const template = templateIn(files, name)
    return template && placesNeeded(template, NO_DATA, false)
  }, [files, name])
  if (!bytes || !places) return null
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-template={name}>
      <p className="text-secondary">{t(howToChange(name))}</p>
      <InAndOut path={file} words={wordsOf(bytes)} accept={filesForTemplates([kindOfTemplate(name)!])} onReplace={isLocked ? undefined : (words) => void run({ do: 'setField', file, path: [], value: words }, t('studio.edit.did.replaced', { title: name }))} />
      <section aria-label={t('studio.edit.places.title')} className="flex min-w-0 flex-col gap-1">
        <h4 className="font-semibold">{t('studio.edit.places.title')}</h4>
        {places.needed.length === 0 ? <p className="text-secondary">{t('studio.edit.places.none', { example: '{{order}}' })}</p> : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {places.needed.map((one) => {
              const how = howUsed(t, one)
              return <li key={one.name} className="min-w-0 py-1.5 wrap-anywhere" data-place={one.name}><code dir="ltr" className="font-mono">{one.name}</code>{how && <span className="text-secondary">{` ${how}`}</span>}</li>
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
