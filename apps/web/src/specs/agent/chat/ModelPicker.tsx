/**
 * AGT-7: the question box's **Model**, a native `<select>` (the keyboard, a screen reader and a phone's own picker
 * work as everywhere): **Default** first (naming the organisation's default connection and its model), then the
 * models of each shared connection in a group of its name. A chat's model that is no longer offered stays shown,
 * marked, with a line under the box that the default answers until another is chosen. Shown while
 * `specs.agent_chat_models` is on and there is something to choose (`pickerShape`, chat-models.ts). While the first list is
 * read its place is held, so that the button that sends the question does not move away from a finger when it comes.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatModelChoice } from '@nexgile/platform-client'
import { choiceOfValue, modelGroups, modelValue, pickerShape, type ModelsState } from './chat-models'

export interface ModelPickerProps {
  state: ModelsState
  /** The open chat's model, or the one a new chat starts with (null: the default). */
  value: AgentChatModelChoice | null
  /** A question is being sent, or the change of model is on its way. */
  disabled: boolean
  onChange(choice: AgentChatModelChoice | null): void
  /** The list is read again when the box takes the focus (after a minute). */
  onFocus?(): void
}

export function ModelPicker({ state, value, disabled, onChange, onFocus }: ModelPickerProps) {
  const { t } = useTranslation()
  const id = useId()
  const noteId = `${id}-note`
  const { show, unavailable } = pickerShape(state, value)
  if (!show) {
    const isComing = state.list === null && (state.status === 'idle' || state.status === 'loading')
    if (!isComing) return null
    return (
      // A key of its own: were it the same element as the field, Safari would go on saying that the field is hidden
      <div key="wait" aria-hidden="true" className="invisible flex">
        <label className="inline-flex items-center">
          <select disabled className="h-7 border text-label-sm" data-chat-model-wait="" />
        </label>
      </div>
    )
  }
  const list = state.list
  const fallback = list?.default ?? null
  const defaultLabel = fallback
    ? fallback.model
      ? t('specs.agent.chat.model.defaultNamed', { connection: fallback.connectionName, model: fallback.model })
      : t('specs.agent.chat.model.defaultConnection', { connection: fallback.connectionName })
    : t('specs.agent.chat.model.default')
  const groups = list ? modelGroups(list) : []
  // a choice the list does not hold (no longer offered, or the list not read yet) is shown as it is
  const listed = value !== null && groups.some((g) => g.connection === value.connection && g.models.includes(value.model))
  const note = unavailable ? t('specs.agent.chat.model.unavailable') : state.status === 'failed' ? t('specs.agent.chat.model.failed') : null
  return (
    // its line wraps under the box instead of widening the field off the buttons' row
    <div key="field" className="flex min-w-0 max-w-full flex-col gap-0.5 sm:max-w-[24rem]" data-chat-model-field="">
      <label className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-label-sm">
        <span className="shrink-0 text-foreground/70">{t('specs.agent.chat.model.label')}</span>
        {/* WebKit lays a select's text out at its longest option's width even where the box is capped, and that width
            made the drawer scroll sideways at 360 px (#824): this box cuts it off. Its 2 px of padding keep the focus
            ring in view (the margin takes back the height) */}
        <span className="-my-0.5 flex min-w-0 overflow-hidden p-0.5" data-chat-model-clip="">
          <select
            value={modelValue(value)}
            disabled={disabled}
            onChange={(e) => onChange(choiceOfValue(e.target.value))}
            onFocus={onFocus}
            aria-describedby={note ? noteId : undefined}
            aria-invalid={unavailable || undefined}
            className={`h-7 min-w-0 max-w-[16rem] truncate rounded-md border bg-background px-1.5 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${unavailable ? 'border-destructive' : 'border-border'}`}
            data-chat-model=""
            {...(unavailable ? { 'data-chat-model-unavailable': '' } : {})}
          >
            <option value="">{defaultLabel}</option>
            {value !== null && !listed && (
              <option value={modelValue(value)}>
                {unavailable ? t('specs.agent.chat.model.unavailableOption', { model: value.model }) : value.model}
              </option>
            )}
            {groups.map((g) => (
              <optgroup key={g.connection} label={g.connectionName}>
                {g.models.map((m) => (
                  <option key={m} value={modelValue({ connection: g.connection, model: m })}>
                    {m}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </span>
      </label>
      {note && (
        <p id={noteId} className={`text-label-sm ${unavailable ? 'text-destructive' : 'text-foreground/65'}`} data-chat-model-note="">
          {note}
        </p>
      )}
    </div>
  )
}
