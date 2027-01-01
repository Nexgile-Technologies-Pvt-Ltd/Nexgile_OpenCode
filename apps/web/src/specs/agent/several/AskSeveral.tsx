/**
 * NXT-2: **Ask several**, beside the button that sends a question: which models shall answer it, what each and all of them cost about for what is
 * typed, and the button that asks them. Nothing is asked before that press. Who cannot ask several finds the reason in the same place.
 *
 * - What is chosen is priced by the platform (`specs.severalAnswers.offer`), from what the models would have to read; the prices are read again
 *   when the list opens and with each other choice.
 * - It is a menu, and on a phone a sheet from below, as the choice of a model beside it is (`model-words/ModelWordPicker.tsx`): a box with the menu
 *   in it, because nothing behind it can be reached then.
 */
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Users } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SEVERAL_ANSWERS_MODELS, type AgentChatModelChoice, type PlatformClient, type SeveralAnswersModel, type SeveralAnswersOffer, type SeveralAnswersOfferBody } from '@nexgile/platform-client'
import { navigateShell } from '../../../shell/router'
import { useIsPhone, useSheetPress } from '../../components/PageBar'
import { aboutWords } from '../../model-words/model-words'
import { chatProblem } from '../chat/model'
import { costWords, type AgentProblem } from '../model'
import { HINDRANCE_KEYS, timesOne } from './model'
import '../../model-words/model-word-picker.css'
import './ask-several.css'

export interface AskSeveralProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  /** The question as it would go now: its text, what it is about and what it points at. */
  question(): Omit<SeveralAnswersOfferBody, 'models'>
  /** Why it cannot be sent now, in a sentence. */
  notNow: string | null
  /** The skill that is chosen, or Plan first, would stay behind. */
  leavesOut: boolean
  /** The page on which a second model is connected, for whoever may do that. */
  settingsHref: string | null
  locale: string
  disabled: boolean
  onAsk(models: AgentChatModelChoice[]): void
}

const keyOf = ({ connection, model }: AgentChatModelChoice): string => `${connection}\n${model}`

export function AskSeveral({ client, orgId, projectId, question, notNow, leavesOut, settingsHref, locale, disabled, onAsk }: AskSeveralProps) {
  const { t } = useTranslation()
  const isPhone = useIsPhone()
  const press = useSheetPress()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [offer, setOffer] = useState<SeveralAnswersOffer | null>(null)
  const [problem, setProblem] = useState<AgentProblem | null>(null)
  const [isReading, setReading] = useState(false)
  /** Null: nobody chose yet, so those that are asked when nobody chooses. */
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const reads = useRef(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const [around, setAround] = useState<HTMLElement | null>(null)

  const isChosen = (m: SeveralAnswersModel) => (chosen ? chosen.has(keyOf(m)) : m.isAsked)
  const models = offer?.models ?? []
  const asked = models.filter(isChosen)
  const isEnough = asked.length >= SEVERAL_ANSWERS_MODELS.least

  const read = async (now: ReadonlySet<string> | null, all: readonly SeveralAnswersModel[]) => {
    const mine = ++reads.current
    setReading(true)
    setProblem(null)
    const wanted = now ? all.filter((m) => now.has(keyOf(m))).map(({ connection, model }) => ({ connection, model })) : []
    try {
      const answer = await client.call('specs.severalAnswers.offer', { params: { orgId, projectId }, body: { ...question(), ...(wanted.length > 0 ? { models: wanted } : {}) } })
      if (mine === reads.current) setOffer(answer)
    } catch (error) {
      if (mine !== reads.current) return
      const why = chatProblem(error)
      // a model of the choice is gone: the list says which ones there are
      if (now && why.key === 'specs.severalAnswers.errors.model') {
        setChosen(null)
        return void read(null, [])
      }
      if (!why.silent) setProblem(why)
    } finally {
      if (mine === reads.current) setReading(false)
    }
  }
  const choose = (m: SeveralAnswersModel, on: boolean) => {
    const next = new Set(asked.map(keyOf))
    if (on) next.add(keyOf(m))
    else next.delete(keyOf(m))
    setChosen(next)
    if (next.size >= SEVERAL_ANSWERS_MODELS.least) void read(next, models)
    // what was priced for other models says nothing about these
    else reads.current++
  }
  const reason = problem ? null : !offer ? null : offer.hindrance ? HINDRANCE_KEYS[offer.hindrance] : null
  const total = !offer || !isEnough ? null : offer.costUsd === null ? t('specs.severalAnswers.ask.noPrice') : t('specs.severalAnswers.ask.total', { cost: costWords(offer.costUsd, locale), count: timesOne(offer.costUsd, offer.oneUsd) })
  const failed = problem && t(problem.key === 'specs.severalAnswers.errors.off' ? problem.key : 'specs.severalAnswers.ask.failed', problem.values)
  const sum = !offer ? '' : [
    total ?? t('specs.severalAnswers.ask.least'),
    total && t('specs.severalAnswers.ask.limit', { cost: costWords(offer.mostUsd, locale) }),
    asked.length >= SEVERAL_ANSWERS_MODELS.most && t('specs.severalAnswers.ask.most'),
  ].filter(Boolean).join(' ')
  const cannot = !isEnough ? t('specs.severalAnswers.ask.least') : notNow

  return (
    <Menu.Root
      modal={isPhone}
      open={isOpen}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) return void reads.current++
        setAround(trigger.current?.closest('dialog') ?? null)
        void read(chosen, models)
      }}
    >
      <Menu.Trigger ref={trigger} aria-haspopup={isPhone ? 'dialog' : 'menu'} className="model-word-quiet ask-several" disabled={disabled} data-ask-several="" {...press.trigger}>
        <Users aria-hidden="true" />
        <span className="model-word-now">{t('specs.severalAnswers.ask.button')}</span>
        <ChevronDown aria-hidden="true" />
      </Menu.Trigger>
      {/* a menu may hold nothing that is read out by itself, so it stands beside it */}
      <span aria-live="polite" className="sr-only" data-ask-several-said="">{!isOpen ? '' : (failed ?? (isReading ? '' : reason ? t(reason) : sum))}</span>
      <Menu.Portal {...(around ? { container: around } : {})}>
        <Menu.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          loop
          className="model-word-menu"
          aria-label={t('specs.severalAnswers.ask.question')}
          aria-labelledby={undefined}
          aria-describedby={`${id}-how`}
          data-ask-several-menu={problem ? 'failed' : !offer ? 'reading' : (offer.hindrance ?? 'ready')}
          {...press.content}
          {...(isPhone ? { role: 'dialog', 'aria-orientation': undefined } : {})}
          onCloseAutoFocus={(event) => {
            // the question that was sent can have put the focus elsewhere already
            if (!isFocusLost() && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(document.activeElement)) event.preventDefault()
          }}
        >
          <div role={isPhone ? 'menu' : 'none'} aria-label={isPhone ? t('specs.severalAnswers.ask.question') : undefined}>
            <Menu.Label className="model-word-question">{t('specs.severalAnswers.ask.question')}</Menu.Label>
            <p id={`${id}-how`} className="ask-several-how">{t('specs.severalAnswers.ask.how')}</p>
            {!offer && !problem && <p className="ask-several-line">{t('specs.severalAnswers.ask.reading')}</p>}
            {problem && (
              <>
                <p className="ask-several-line" data-ask-several-problem={problem.key}>{failed}</p>
                <Menu.Item className="model-word-entry" onSelect={(event) => { event.preventDefault(); void read(chosen, models) }} data-ask-several-again="">{t('specs.severalAnswers.ask.again')}</Menu.Item>
              </>
            )}
            {reason && (
              <>
                <p className="ask-several-line" data-ask-several-none={offer?.hindrance}>{t(reason)}</p>
                {settingsHref && offer?.hindrance !== 'guest' && <Menu.Item className="model-word-entry" onSelect={() => navigateShell(settingsHref)}>{t('specs.severalAnswers.ask.settings')}</Menu.Item>}
              </>
            )}
            {!problem && !reason && offer && (
              <>
                <Menu.Group aria-label={t('specs.severalAnswers.ask.question')}>
                  {models.map((m) => {
                    const on = isChosen(m)
                    return <Model key={keyOf(m)} model={m} on={on} locked={!on && asked.length >= SEVERAL_ANSWERS_MODELS.most} onChange={(next) => choose(m, next)} />
                  })}
                </Menu.Group>
                <div className="ask-several-sum" aria-busy={isReading || undefined}>
                  <p id={`${id}-sum`} data-ask-several-cost={offer.costUsd ?? ''}>
                    {sum}
                  </p>
                  {leavesOut && <p>{t('specs.severalAnswers.ask.without')}</p>}
                  {isEnough && notNow && <p id={`${id}-not-now`} data-ask-several-not-now="">{notNow}</p>}
                </div>
                <Menu.Item
                  className="ask-several-send"
                  disabled={cannot !== null || isReading}
                  aria-describedby={`${id}-sum${isEnough && notNow ? ` ${id}-not-now` : ''}`}
                  onSelect={() => onAsk(asked.map(({ connection, model }) => ({ connection, model })))}
                  data-ask-several-send={asked.length}
                >
                  {t('specs.severalAnswers.ask.send', { count: asked.length })}
                </Menu.Item>
              </>
            )}
          </div>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function Model({ model: m, on, locked, onChange }: { model: SeveralAnswersModel; on: boolean; locked: boolean; onChange(on: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Menu.CheckboxItem
      checked={on}
      disabled={locked}
      className="model-word-entry"
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-over ${id}-cost`}
      // it stays open: several are chosen
      onSelect={(event) => event.preventDefault()}
      onCheckedChange={onChange}
      data-ask-several-model={m.model}
    >
      <span aria-hidden="true" className="ask-several-box"><Menu.ItemIndicator><Check /></Menu.ItemIndicator></span>
      <span className="model-word-said">
        <span id={`${id}-name`} dir="auto" className="font-semibold">{m.model}</span>{' '}
        <span id={`${id}-over`} dir="auto">{t('specs.severalAnswers.ask.sameModel', { connection: m.connectionName })}</span>
      </span>
      <span id={`${id}-cost`} className="model-word-cost">{aboutWords(m.costUsd, t)}</span>
    </Menu.CheckboxItem>
  )
}
