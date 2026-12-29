/** What a conversation is made with (CHT-6): which agent, which models answer side by side, where, and who the person is. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { FOCUS } from '../../changes/parts'
import { FIELD, LABEL } from '../../tests/parts'
import { NEW_CHAT, type TryPlace } from '../place'
import type { TryArea } from '../start'
import { modelWords } from './chat-words'
import type { Talker } from './talk'

/** "Run a case" or "Chat": two ways to try the same version, each with an address of its own. */
export function TwoWays({ now, hrefOf, onMove }: { now: 'case' | 'chat'; hrefOf(to: Partial<TryPlace>): string; onMove(): void }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('studio.try.ways.label')} className="inline-flex w-fit min-w-0 max-w-full flex-wrap rounded-lg border border-border bg-background p-0.5" data-try-ways={now}>
      {([['case', {}, 'studio.try.ways.case'], ['chat', { chat: NEW_CHAT }, 'studio.try.ways.chat']] as const).map(([name, to, words]) => (
        <ShellLink
          key={name} href={hrefOf(to)} onClick={onMove} aria-current={name === now ? 'page' : undefined} data-try-way={name}
          className={`inline-flex min-h-8 items-center rounded-md px-3 text-label-sm font-medium hover:bg-fill-hover aria-[current=page]:bg-accent-tint aria-[current=page]:text-accent ${FOCUS}`}
        >{t(words)}</ShellLink>
      ))}
    </nav>
  )
}

export function Compare({ agent, area, models, most = STUDIO_TRY_LIMITS.chatModels, disabled, onChange }: { agent: Talker | null; area: TryArea | null; models: readonly (string | null)[]; most?: number; disabled: boolean; onChange(models: (string | null)[]): void }) {
  const { t } = useTranslation()
  // null is the model that the package names for the agent, so that one is not offered a second time
  const known = [null, ...(area?.models ?? []).map(({ role }) => role).filter((role) => role !== agent?.model)]
  const all = [...known, ...models.filter((role) => !known.includes(role))]
  const free = all.filter((role) => !models.includes(role))
  return (
    <div role="group" aria-label={t('studio.try.chat.compare')} className="flex min-w-0 flex-wrap items-center gap-2" data-chat-models={models.length}>
      <span className={LABEL} aria-hidden="true">{t('studio.try.chat.compare')}</span>
      {models.map((role, index) => (
        <span key={index} className="inline-flex min-w-0 max-w-full items-center">
          <select
            value={role ?? ''} disabled={disabled} aria-label={t('studio.try.chat.modelNumber', { number: index + 1 })} data-chat-model={role ?? ''}
            onChange={({ target }) => { const next = target.value === '' ? null : target.value; onChange(models.map((one, at) => (at === index ? next : one))) }} className={`${FIELD} h-9 min-w-0 max-w-full truncate`}
          >
            {all.filter((one) => one === role || !models.includes(one)).map((one) => <option key={one ?? ''} value={one ?? ''}>{modelWords(t, one, agent, area)}</option>)}
          </select>
          {models.length > 1 && (
            <button
              type="button" disabled={disabled} aria-label={t('studio.try.chat.withoutModel', { model: modelWords(t, role, agent, area) })} title={t('studio.try.chat.withoutModel', { model: modelWords(t, role, agent, area) })} onClick={() => onChange(models.filter((_, at) => at !== index))}
              className={`grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:opacity-40 ${FOCUS}`} data-without-model={role ?? ''}
            ><X aria-hidden="true" className="size-3.5" /></button>
          )}
        </span>
      ))}
      {models.length < most && free.length > 0 && (
        <SecondaryButton onClick={() => onChange([...models, free[0]!])} disabled={disabled} aria-label={t('studio.try.chat.anotherModel')} className="min-h-9 gap-1.5 px-3" data-another-model=""><Plus aria-hidden="true" className="size-4" />{t('studio.try.chat.modelWord')}</SecondaryButton>
      )}
    </div>
  )
}

/** A choice in the panel beside the conversation. With only one it is a line of text. */
export function Choice({ label, value, options, disabled, onChange, name }: { label: string; value: string; options: ReadonlyArray<readonly [value: string, words: string]>; disabled: boolean; onChange(value: string): void; name: string }) {
  const id = useId()
  if (options.length <= 1) return <p dir="auto" className="wrap-anywhere" data-chat-only={name}><span className="sr-only">{label}: </span>{options[0]?.[1] ?? value}</p>
  return (
    <>
      <label htmlFor={id} className="sr-only">{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 w-full`} data-chat-choice={name}>
        {options.map(([one, words]) => <option key={one} value={one}>{words}</option>)}
      </select>
    </>
  )
}
