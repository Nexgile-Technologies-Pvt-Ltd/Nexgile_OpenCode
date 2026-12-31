/**
 * TIM-2: the choice of a model beside the button that sends a question. With `specs.full_depth` it is one word (`ModelWordPicker.tsx`), with what
 * each word costs for what is typed; under Details one of the models can be named, as until now, and a chat that has a named one shows it. Without
 * it, and while the words are switched off, it is the list of names (`ModelPicker.tsx`).
 *
 * When the words cannot be read there is nothing to choose, and the question goes with the word that the chat has, or Recommended.
 */
import { useId, useState } from 'react'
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
  /** Something is typed, and it can be sent: what stands around the button stays where it is. */
  isTyped?: boolean
  disabled: boolean
  onChoose(pick: ChatModelPick): void
}

export function ChatModelChoice({ offer, isTyped = false, ...rest }: ChatModelChoiceProps) {
  const read = offer.words
  const isComing = read?.isComing ?? false
  // The words' place is held while they are read, so that the button beside it does not move away from a finger. When there turns out to be
  // nothing to choose, it is given up only once nothing is typed.
  const [isHeld, setHeld] = useState(isComing)
  if (isComing ? !isHeld : isHeld && !isTyped) setHeld(isComing)
  if (!read) return <ModelPicker state={offer.state} value={offer.value} disabled={rest.disabled} onChange={(model) => rest.onChoose({ model })} onFocus={() => offer.load()} />
  if (mayChooseModel(read.words)) return <WordOfChat offer={offer} words={read.words} {...rest} />
  return isComing || isHeld ? <span aria-hidden="true" className="model-word-quiet invisible" data-chat-model-wait={isComing ? '' : undefined}>&nbsp;</span> : null
}

function WordOfChat({ offer, words, work, disabled, onChoose }: Omit<ChatModelChoiceProps, 'isTyped'> & { words: ModelWordsHere }) {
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
