import { useTranslation } from 'react-i18next'
import { getModelShortName, type ModelDefinition } from '@config/models'
import { stripPiPrefixForDisplay } from './model-picker-helpers'

/** The same model label in a chat, a connection submenu, and the compact picker. */
export function ModelOptionLabel({ model }: { model: string | ModelDefinition }) {
  const { t } = useTranslation()
  const name = typeof model === 'string'
    ? stripPiPrefixForDisplay(getModelShortName(model))
    : model.name ?? stripPiPrefixForDisplay(model.id)
  const extended = typeof model !== 'string' && model.descriptionKey === 'chat.modelPicker.context1M'

  return (
    <span className="flex min-w-0 items-baseline gap-1.5 font-medium">
      <span className="truncate" title={name}>{name}</span>
      {extended && <span className="shrink-0 text-label-sm font-normal text-tertiary">{t('chat.modelPicker.context1M')}</span>}
    </span>
  )
}
