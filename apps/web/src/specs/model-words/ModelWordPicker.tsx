/**
 * TIM-2: the one choice of a model in Specs and Cowork: how strong shall it be? A button with one word; a press opens **Recommended**, **Strong**
 * and **Quick** with what each is good for and about what it costs for this piece of work, and **Details** with the names of the models. On a
 * phone it is a sheet from below: a box with the menu in it, because nothing behind it can be reached then.
 *
 * - The names are seen only under Details. In a chat one of them can be chosen there too (`named`), and it then stands in the button.
 * - Without `specs.full_depth` (`words.of` is absent) it is the list of before, `ModelWordSelect`.
 * - What it costs comes with the words (`specs.modelWords.get`); who has better numbers gives them (`prices`), such as the tree of a take-over.
 */
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { MODEL_WORDS, type ModelWord, type ModelWork } from '@nexgile/platform-client'
import { useIsPhone, useSheetPress } from '../components/PageBar'
import { aboutWords, MODEL_WORD_NAMES, modelWordHint, modelWordUse, namesBehind, pricesOfWork, type PriceByWord } from './model-words'
import { ModelWordSelect } from './ModelWordSelect'
import type { ModelWordsHere } from './use-model-words'
import './model-word-picker.css'

/** The models that may be named in this place, by the connection that offers them. */
export interface NamedModels {
  /** The one that is chosen, as `groups` has it; null: a word is. */
  value: string | null
  /** What the button says of it. */
  label: string | null
  groups: ReadonlyArray<{ id: string; name: string; models: ReadonlyArray<{ value: string; name: string }> }>
  /** In place of the list, or over it: it is read, or cannot be. */
  note?: string | null
  onChange(value: string): void
  onOpen?(): void
}

export interface ModelWordPickerProps {
  id: string
  /** Null: `unset`, or a model of `named`, is chosen. */
  value: ModelWord | null
  words: ModelWordsHere
  /** What is done with it, for the price. */
  work: ModelWork
  /** Of somebody who knows it better; null: nobody can say what this work costs. */
  prices?: PriceByWord | null | undefined
  onChange(word: ModelWord | null): void
  disabled?: boolean
  /** The entry for "nobody chose one here", where that is something else than Recommended. */
  unset?: { label: string; hint: string } | undefined
  named?: NamedModels
  labelClass?: string
  selectClass: string
  hintClass?: string
}

const UNSET = 'unset'
/** No word is `named:…`, and no name of a connection begins so. */
const NAMED = 'named:'

/** With its label and one sentence on what the word does: in a form. */
export function ModelWordPicker(props: ModelWordPickerProps) {
  const { t } = useTranslation()
  const { id, value, words, unset, labelClass = 'text-label-sm font-medium', selectClass, hintClass = 'text-label-sm text-foreground/70' } = props
  if (!words.of) {
    const { onChange, disabled } = props
    return <ModelWordSelect {...{ id, value, words, onChange, labelClass, selectClass, hintClass }} {...(disabled === undefined ? {} : { disabled })} {...(unset ? { unset } : {})} />
  }
  return (
    <>
      <label id={`${id}-label`} htmlFor={id} className={labelClass}>{t('specs.modelWord.label')}</label>
      <ModelWordButton {...props} labelledBy={`${id}-label`} describedBy={`${id}-hint`} buttonClass={`model-word-field ${selectClass}`} />
      <p id={`${id}-hint`} className={hintClass}>{value === null && unset ? unset.hint : t(modelWordHint(value ?? 'recommended', words))}</p>
    </>
  )
}

export interface ModelWordButtonProps extends Omit<ModelWordPickerProps, 'labelClass' | 'selectClass' | 'hintClass'> {
  /** The element with the label; absent: a screen reader hears "Model" before the word. */
  labelledBy?: string
  describedBy?: string | undefined
  isInvalid?: boolean
  buttonClass?: string
}

/** The button with the word, and its list: beside the button that sends a question, and in the row of a field. */
export function ModelWordButton({ id, value, words, work, prices, onChange, disabled, unset, named, labelledBy, describedBy, isInvalid, buttonClass = 'model-word-quiet' }: ModelWordButtonProps) {
  const { t } = useTranslation()
  const isPhone = useIsPhone()
  const press = useSheetPress()
  const uid = useId()
  const [isOpen, setOpen] = useState(false)
  const [hasDetails, setDetails] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  /** The window that the button stands in: the list of one in a window belongs into it, else it lies behind it and cannot be pressed. */
  const [around, setAround] = useState<HTMLElement | null>(null)
  const of = words.of ?? 'run'
  const costs = prices === undefined ? pricesOfWork(words, work) : prices
  const isNamed = value === null && (named?.value ?? null) !== null
  const shown = isNamed ? named?.label ?? '' : value === null && unset ? unset.label : t(MODEL_WORD_NAMES[value ?? 'recommended'])
  const chosen = isNamed ? NAMED + named!.value! : value ?? (unset ? UNSET : 'recommended')
  const choose = (next: string) => {
    if (next.startsWith(NAMED)) return named?.onChange(next.slice(NAMED.length))
    onChange(next === UNSET ? null : (next as ModelWord))
  }
  const names = namesBehind(words, of, t)
  return (
    <Menu.Root
      modal={isPhone}
      open={isOpen}
      onOpenChange={(next) => {
        setOpen(next)
        // the one that is chosen shows
        setDetails(next && isNamed)
        if (!next) return
        setAround(trigger.current?.closest('dialog') ?? null)
        words.onOpen?.()
        if (isNamed) named?.onOpen?.()
      }}
    >
      <Menu.Trigger
        ref={trigger}
        id={id}
        aria-haspopup={isPhone ? 'dialog' : 'menu'}
        className={buttonClass}
        disabled={disabled}
        aria-labelledby={labelledBy ? `${labelledBy} ${uid}-now` : `${uid}-label ${uid}-now`}
        aria-describedby={describedBy}
        data-invalid={isInvalid || undefined}
        data-model-word-choice={isNamed ? 'named' : value ?? ''}
        {...press.trigger}
      >
        {!labelledBy && <span id={`${uid}-label`} className="sr-only">{t('specs.modelWord.label')}</span>}
        <span id={`${uid}-now`} className="model-word-now" dir="auto">{shown}</span>
        <ChevronDown aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal {...(around ? { container: around } : {})}>
        <Menu.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          loop
          className="model-word-menu"
          aria-label={t('specs.modelWord.question')}
          aria-labelledby={undefined}
          data-model-word-menu=""
          {...press.content}
          {...(isPhone ? { role: 'dialog', 'aria-orientation': undefined } : {})}
          onCloseAutoFocus={(event) => {
            // the choice can have put the focus elsewhere already
            if (!isFocusLost() && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(document.activeElement)) event.preventDefault()
          }}
        >
          <div role={isPhone ? 'menu' : 'none'} aria-label={isPhone ? t('specs.modelWord.question') : undefined}>
            <Menu.Label className="model-word-question">{t('specs.modelWord.question')}</Menu.Label>
            <Menu.RadioGroup value={chosen} onValueChange={choose}>
              {unset && <Choice value={UNSET} name={unset.label} use={unset.hint} />}
              {MODEL_WORDS.map((word) => (
                <Choice key={word} value={word} name={t(MODEL_WORD_NAMES[word])} use={t(modelWordUse(word, of, words.isSet))} cost={costs ? aboutWords(costs[word], t) : undefined} />
              ))}
            </Menu.RadioGroup>
            <Menu.Item
              className="model-word-entry"
              aria-expanded={hasDetails}
              aria-describedby={hasDetails ? `${uid}-names` : undefined}
              onSelect={(event) => {
                event.preventDefault()
                if (!hasDetails) named?.onOpen?.()
                setDetails(!hasDetails)
              }}
              data-model-word-details={hasDetails ? 'open' : ''}
            >
              <ChevronRight aria-hidden="true" className={`model-word-fold ${hasDetails ? 'rotate-90' : 'rtl:rotate-180'}`} />
              {t('specs.modelWord.details')}
            </Menu.Item>
            {hasDetails && (
              <div className="model-word-names" data-model-word-names="">
                <div id={`${uid}-names`}>
                  {names.length === 0 && <p>{t('specs.modelWord.nothingBehind')}</p>}
                  {names.map(({ word, names: said }) => (
                    <p key={word}><span className="font-semibold">{t(MODEL_WORD_NAMES[word])}</span>: <span dir="auto">{said}</span></p>
                  ))}
                  {named && named.groups.length > 0 && <p className="model-word-or">{t('specs.modelWord.orByName')}</p>}
                  {named?.note && <p role="status">{named.note}</p>}
                </div>
                {named && named.groups.length > 0 && (
                  <Menu.RadioGroup value={chosen} onValueChange={choose}>
                    {named.groups.map((group) => (
                      <Menu.Group key={group.id} aria-label={group.name}>
                        {named.groups.length > 1 && <Menu.Label className="model-word-group" dir="auto">{group.name}</Menu.Label>}
                        {group.models.map((model) => <Choice key={model.value} value={NAMED + model.value} name={model.name} isName />)}
                      </Menu.Group>
                    ))}
                  </Menu.RadioGroup>
                )}
              </div>
            )}
          </div>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function Choice({ value, name, use, cost, isName = false }: { value: string; name: string; use?: ReactNode; cost?: string | undefined; isName?: boolean }) {
  const id = useId()
  const more = [use && `${id}-use`, cost && `${id}-cost`].filter(Boolean).join(' ')
  return (
    <Menu.RadioItem value={value} className="model-word-entry" aria-labelledby={`${id}-name`} aria-describedby={more || undefined} data-model-word={value}>
      <span aria-hidden="true" className="model-word-dot"><Menu.ItemIndicator /></span>
      <span className="model-word-said">
        <span id={`${id}-name`} dir="auto" className={isName ? undefined : 'font-semibold'}>{name}</span>
        {use && <>{' '}<span id={`${id}-use`}>{use}</span></>}
      </span>
      {cost && <span id={`${id}-cost`} className="model-word-cost" data-model-word-cost="">{cost}</span>}
    </Menu.RadioItem>
  )
}
