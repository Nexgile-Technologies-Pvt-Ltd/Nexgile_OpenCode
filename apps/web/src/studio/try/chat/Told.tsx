/** What the model was told (CHT-6): its instructions beside the conversation, and everything that it read in a dialog. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { TryToldInput } from '@nexgile/agent-spec/studio-link'
import { formatBytes, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { FOCUS, Problem, Reading } from '../../changes/parts'
import { useRead, type Answer } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { FIELD, LABEL, SUMMARY } from '../../tests/parts'
import { TryStore } from '../try-store'
import { modelWords as callWords } from '../words'
import { isOpenTry, toldIn, turnsOf, type SeenAnswer, type SeenChat } from './talk'

type Told = NonNullable<ReturnType<typeof toldIn>>
interface Deps { client: StudioClient; params: { orgId: string; projectId: string } }

/** The page has it of an answer that it followed. Of any other it is asked for here. */
function useTold({ client, params }: Deps, answer: SeenAnswer | null): Pick<Answer<Told>, 'error' | 'reading' | 'again'> & { told: Told | null } {
  const known = answer?.seen ? toldIn(answer.seen) : null
  const id = answer && known === null && !isOpenTry(answer.try) ? answer.try.id : null
  const ask = useCallback(async (signal: AbortSignal) => {
    const seen = await new TryStore({ client, params }, id!).readWhole(signal)
    return seen && toldIn(seen)
  }, [client, params, id])
  const { value, error, reading, again } = useRead(id === null ? null : ask)
  return { told: known ?? value, error, reading, again }
}

const TEXT = `min-w-0 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere ${FOCUS}`

/** `before`: what the package says, as long as there is no answer. */
export function Instructions({ client, params, answer, before }: Deps & { answer: SeenAnswer | null; before: string }) {
  const { t } = useTranslation()
  const { told, reading } = useTold({ client, params }, answer)
  const text = told ? ('told' in told ? told.told.instructions : told.cut) : before
  return (
    <>
      <pre dir="auto" tabIndex={0} role="group" aria-label={t('studio.try.chat.told.title')} className={`${TEXT} max-h-48 min-h-24`} data-chat-instructions={told ? 'told' : 'package'}>{written(text)}</pre>
      {answer === null && <p className="text-label-sm text-secondary">{t('studio.try.chat.told.ofPackage')}</p>}
      {reading && <Reading text={t('studio.try.chat.told.reading')} />}
    </>
  )
}

const WHO: Readonly<Record<TryToldInput['messages'][number]['by'], string>> = { person: 'studio.try.chat.told.byPerson', agent: 'studio.try.chat.told.byAgent', tool: 'studio.try.chat.told.byTool' }

/** Everything that went to the model for one answer: for its last call, because each one holds what the ones before it had. */
export function ToldDialog({ client, params, chat, model: first, nameOf, onClose }: Deps & { chat: SeenChat; model: string | null; nameOf(model: string | null): string; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [model, setModel] = useState(first)
  const turns = turnsOf(chat, model)
  const [group, setGroup] = useState<string | null>(null)
  const turn = turns.find((one) => one.group === group) ?? turns.at(-1)
  const { told, error, reading, again } = useTold({ client, params }, turn?.answer ?? null)
  const calls = turn?.answer.seen?.steps.flatMap(({ models }) => models) ?? []
  return (
    <SettingsDialog
      name="try-chat-told" wide="xl" scrollBody title={t('studio.try.chat.told.all')} description={<p>{t('studio.try.chat.told.about')}</p>} onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('studio.try.chat.close')}</SecondaryButton>}
    >
      <div className="grid min-w-0 gap-3 text-label sm:grid-cols-2">
        {chat.models.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-model`} className={LABEL}>{t('studio.try.chat.modelWord')}</label>
            <select id={`${id}-model`} value={model ?? ''} onChange={({ target }) => setModel(target.value === '' ? null : target.value)} className={`${FIELD} h-9 w-full`} data-told-model="">
              {chat.models.map((one) => <option key={one ?? ''} value={one ?? ''}>{nameOf(one)}</option>)}
            </select>
          </div>
        )}
        {turns.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-turn`} className={LABEL}>{t('studio.try.chat.told.message')}</label>
            <select id={`${id}-turn`} value={turn!.group} onChange={({ target }) => setGroup(target.value)} className={`${FIELD} h-9 w-full truncate`} data-told-turn="">
              {turns.map((one) => <option key={one.group} value={one.group}>{t('studio.try.chat.told.oneMessage', { number: one.turn, text: startOf(one.text, 100) || one.files[0]?.name })}</option>)}
            </select>
          </div>
        )}
      </div>
      {error !== null && <Problem error={error} onRetry={again} />}
      {reading && <Reading text={t('studio.try.chat.told.reading')} />}
      {!told && !reading && error === null && <p className="text-label text-secondary" data-told-nothing="">{t(turn && isOpenTry(turn.answer.try) ? 'studio.try.chat.told.notYet' : 'studio.try.chat.told.nothing')}</p>}
      {told && 'cut' in told && (
        <>
          <p className="text-label text-secondary">{t('studio.try.value.beginning', { size: formatBytes(told.bytes) })}</p>
          <pre dir="ltr" tabIndex={0} role="group" aria-label={t('studio.try.chat.told.all')} className={`${TEXT} max-h-[50dvh]`}>{written(told.cut)}</pre>
        </>
      )}
      {told && 'told' in told && <Whole told={told.told} />}
      {calls.length > 0 && <p className="text-label-sm text-secondary" data-told-calls={calls.length}>{callWords(t, calls)}</p>}
    </SettingsDialog>
  )
}

function Whole({ told: { instructions, messages, tools } }: { told: TryToldInput }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label" data-told-whole="">
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className="font-semibold">{t('studio.try.chat.told.instructions')}</h3>
        <pre dir="auto" tabIndex={0} role="group" aria-label={t('studio.try.chat.told.instructions')} className={`${TEXT} max-h-[40dvh]`} data-told-instructions="">{written(instructions)}</pre>
      </section>
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className="font-semibold">{t('studio.try.chat.told.messages', { count: messages.length, number: formatNumber(messages.length) })}</h3>
        <ol role="list" className="flex min-w-0 flex-col gap-2">
          {messages.map(({ by, text, tools: asked = [], pictures }, index) => (
            <li key={index} className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2" data-told-message={by}>
              <p className="text-label-sm font-medium text-secondary">{t(WHO[by])}{by === 'tool' && asked[0] && <>: <bdi>{written(asked[0].name)}</bdi></>}</p>
              {text !== '' && <p dir="auto" className="max-h-60 overflow-y-auto whitespace-pre-wrap wrap-anywhere">{written(text)}</p>}
              {by === 'agent' && asked.map(({ name, input }, at) => <pre key={at} dir="ltr" className="min-w-0 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere">{written(`${name} ${JSON.stringify(input)}`)}</pre>)}
              {pictures !== undefined && <p className="text-label-sm text-secondary">{t('studio.try.chat.told.pictures', { count: pictures })}</p>}
            </li>
          ))}
        </ol>
      </section>
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className="font-semibold">{t('studio.try.chat.told.tools', { count: tools.length, number: formatNumber(tools.length) })}</h3>
        {tools.length === 0 && <p className="text-secondary">{t('studio.try.chat.told.noTools')}</p>}
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {tools.map(({ name, description, input }) => (
            <li key={name} className="min-w-0 rounded-md border border-border p-2" data-told-tool={name}>
              <details>
                <summary className={SUMMARY}><bdi className="min-w-0 wrap-anywhere">{written(name)}</bdi></summary>
                <p dir="auto" className="mt-2 whitespace-pre-wrap wrap-anywhere">{written(description)}</p>
                <pre dir="ltr" className="mt-2 min-w-0 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere">{written(JSON.stringify(input, null, 2))}</pre>
              </details>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
