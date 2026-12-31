/**
 * TIM-2: the choice of a model beside the button that sends a question. With `specs.full_depth` it is one word (`ModelWordPicker.tsx`), with what
 * each word costs for what is typed; under Details one of the models can be named, as until now, and a chat that has a named one shows it. Without
 * it, and while the words are switched off, it is the list of names (`ModelPicker.tsx`).
 *
 * When the words cannot be read there is nothing to choose, and the question goes with the word that the chat has, or Recommended.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatModelChoice, ModelWord, ModelWork } from '@nexgile/platform-client'
import { mayChooseModel } from '../../model-words/model-words'
import { ModelWordButton } from '../../model-words/ModelWordPicker'
import type { ModelWordsHere, ModelWordsRead } from '../../model-words/use-model-words'
import { choiceOfValue, modelGroups, modelValue, pickerShape, type ModelsState } from './chat-models'
import { ModelPicker } from './ModelPicker'

/** What a person chose for a chat: a word, or a model by its name (null: the default). */
export type ChatModelPick = { word: ModelWord } | { model: AgentChatModelChoice | null }

export interface ModelOffer {
  state: ModelsState
  /** The open chat's model (or the one a new chat starts with) as shown, a change on its way included. */
  value: AgentChatModelChoice | null
  /** TIM-2: the words; null while a chat has none. */
  words: ModelWordsRead | null
  word: ModelWord | null
  /** A change of model is on its way. */
  changing: boolean
  /** Reads the list again (after a minute, or at once with `force`). */
  load(opts?: { force?: boolean }): void
}

export interface ChatModelChoiceProps {
  offer: ModelOffer
  /** What the typed question asks for. */
  work: ModelWork
  disabled: boolean
  onChoose(pick: ChatModelPick): void
}

export function ChatModelChoice({ offer, work, disabled, onChoose }: ChatModelChoiceProps) {
  if (!offer.words) return <ModelPicker state={offer.state} value={offer.value} disabled={disabled} onChange={(model) => onChoose({ model })} onFocus={() => offer.load()} />
  const { words, isComing } = offer.words
  // its place is held, so that the button beside it does not move away from a finger
  if (isComing) return <span aria-hidden="true" className="model-word-quiet invisible" data-chat-model-wait="">&nbsp;</span>
  return mayChooseModel(words) ? <WordOfChat offer={offer} words={words} work={work} disabled={disabled} onChoose={onChoose} /> : null
}

function WordOfChat({ offer, words, work, disabled, onChoose }: ChatModelChoiceProps & { words: ModelWordsHere }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, value } = offer
  const isGone = pickerShape(state, value).unavailable
  const note = state.list ? null : t(state.status === 'failed' ? 'specs.modelWord.namesFailed' : 'specs.modelWord.namesReading')
  return (
    <div className="flex min-w-0 max-w-full flex-col items-end gap-0.5" data-chat-model-word="">
      <ModelWordButton
        id={id}
        value={value ? null : offer.word ?? 'recommended'}
        words={words}
        work={work}
        disabled={disabled}
        isInvalid={isGone}
        describedBy={isGone ? `${id}-note` : undefined}
        onChange={(word) => onChoose({ word: word ?? 'recommended' })}
        named={{
          value: value ? modelValue(value) : null,
          label: value?.model ?? null,
          groups: state.list ? modelGroups(state.list).map((g) => ({ id: g.connection, name: g.connectionName, models: g.models.map((name) => ({ value: modelValue({ connection: g.connection, model: name }), name })) })) : [],
          note,
          onChange: (next) => onChoose({ model: choiceOfValue(next) }),
          onOpen: () => offer.load(),
        }}
      />
      {isGone && <p id={`${id}-note`} className="text-label-sm text-destructive" data-chat-model-note="">{t('specs.agent.chat.model.unavailableWord')}</p>}
    </div>
  )
}
