/** DPH-8: a picture is attached, and the model that would answer cannot look at pictures: that is said before the question is sent, with the models that can. */
import { useTranslation } from 'react-i18next'
import { EyeOff } from 'lucide-react'
import { MODEL_WORD_OF_KIND, modelKindFor, type AgentChatModelChoice, type ModelWork } from '@nexgile/platform-client'
import type { ModelOffer } from '../agent/chat/ChatModelChoice'
import { SecondaryButton } from '../../pages/page-parts'
import { FirstChoices } from '../components/FoundMore'

const OFFERED = 3

/** The model that would answer, by its name or by the chat's word (TIM-2), and those that can look at a picture; null when it can, and when nobody knows. */
export function blindModel(offer: Pick<ModelOffer, 'state' | 'value' | 'word'> & { words: Pick<NonNullable<ModelOffer['words']>, 'words'> | null } | null, work: ModelWork): { model: string; others: AgentChatModelChoice[] } | null {
  const list = offer?.state.list
  if (!list) return null
  const { value, word } = offer
  const words = value ? null : offer.words?.words
  const behind = words?.isSet || word ? words?.words?.[MODEL_WORD_OF_KIND[modelKindFor(word ?? 'recommended', work)]].model : undefined
  const own = value ? list.models.find((m) => m.connection === value.connection && m.model === value.model) : behind ? list.models.find((m) => m.model === behind) : list.default
  if (!own?.model || own.seesPictures !== false) return null
  return { model: own.model, others: list.models.filter((m) => m.seesPictures === true).map(({ connection, model }) => ({ connection, model })) }
}

export function BlindModel({ blind, disabled, onChoose }: { blind: NonNullable<ReturnType<typeof blindModel>>; disabled: boolean; onChoose(choice: AgentChatModelChoice): void }) {
  const { t } = useTranslation()
  const { model, others } = blind
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 rounded-md border border-border bg-foreground/[0.03] px-2 py-1.5 text-label-sm" role="status" data-chat-blind={model}>
      <p className="flex min-w-0 items-start gap-1.5">
        <EyeOff aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{t(others.length > 0 ? 'specs.taken.blind.text' : 'specs.taken.blind.none', { model })}</span>
      </p>
      {others.length > 0 && (
        <div className="flex min-w-0 max-w-full flex-wrap gap-1.5">
          <FirstChoices items={others} most={OFFERED} disabled={disabled}>{(choice) => (
            <SecondaryButton key={`${choice.connection}/${choice.model}`} className="h-7 max-w-full px-2 text-label-sm" disabled={disabled} onClick={() => onChoose(choice)} data-chat-blind-use={choice.model}>
              <span className="min-w-0 truncate">{t('specs.taken.blind.use', { model: choice.model })}</span>
            </SecondaryButton>
          )}</FirstChoices>
        </div>
      )}
    </div>
  )
}
