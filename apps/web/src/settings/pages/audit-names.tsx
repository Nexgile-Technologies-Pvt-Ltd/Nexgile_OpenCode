/** What an event of the audit log is about, in words (END-5; docs/cloud/audit-log.md, "What an entry is about"). The log holds numbers; the names come with the list. */
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { type AuditEventSummary, type AuditNamed, type AuditThing, auditTargetName } from '@nexgile/platform-client'
import { formatExactTime, formatShortDateTime } from '../format'
import { auditTextIfAny } from './audit-overview/words'

const nameFor = (event: AuditEventSummary, id: string): AuditNamed | undefined => event.names?.[id.toLowerCase()]

/** What tells this entry apart from others of the same action, for somebody who hears only the names of the buttons: when it was (a workspace that opens makes several within a second), whose it is, and what it is about. */
export function auditEntryInWords(event: AuditEventSummary, actor: string, locale: string): string {
  const named = event.target && nameFor(event, event.target.id)
  return [formatExactTime(event.occurredAt, locale), actor, named?.name ?? event.target?.id].filter(Boolean).join(' · ')
}

/** Whatever there is once in an organisation has its number, and there is no second one that it could be taken for. */
const ONE_OF_A_KIND = new Set(['organization', 'org', 'studio_registry', 'studio_all_runtimes'])
/** Whether "everything that happened to it" is a question: what happened to the organisation itself is no one thing. */
export const isAboutOneThing = ({ target }: AuditEventSummary): boolean => target !== null && !ONE_OF_A_KIND.has(target.type)

/** "Skill", or the type in words where it has no name of its own. */
export function useTargetWord(): (type: string) => string {
  const { t, i18n } = useTranslation()
  return type => auditTargetName(type, auditTextIfAny(t, i18n))
}

/** The words before a number in the details that say where something is: not who did it, for whom, or where it was before. */
const PLACE =
  /^(?:spec|document|file|folder|(?:work_?)?item|case|bug|theme|release|program|list|set|table|standard|automation|(?:git_)?repository|template|phase|(?:parity_|cutover_)?plan|label|(?:library_)?skill|connection|change|urgent_?fix|rehearsal|run|runtime|way|branch|text)_?id$/i
const PROJECT = /^project_?id$/i

/**
 * Where it happened, as far as the details say it by name: a comment, a source or an approval has no name of its own, and belongs to a document. Of what has one,
 * it is the project.
 */
export function placeOf(event: AuditEventSummary): AuditNamed | undefined {
  const { target } = event
  const others = namesInDetails(event).filter(({ id }) => id.toLowerCase() !== target?.id.toLowerCase())
  const project = others.find(({ key }) => PROJECT.test(key))
  return (target && nameFor(event, target.id) ? project : (others.find(({ key }) => PLACE.test(key)) ?? project))?.named
}

/** The name that the thing had when it happened, and what became of it. */
function Named({ named, kind, place }: { named: AuditNamed; kind?: string; place?: AuditNamed }) {
  const { t } = useTranslation()
  const since = [
    ...(kind ? [kind] : []),
    ...(named.was ? [t(named.isGone ? 'web.settings.audit.lastCalled' : 'web.settings.audit.nowCalled', { name: named.name })] : []),
    ...(named.isGone ? [t('web.settings.audit.deleted')] : []),
    ...(place ? [t('web.settings.audit.in', { name: place.was ?? place.name })] : []),
  ]
  return (
    <>
      <span className="[overflow-wrap:anywhere] font-medium text-foreground" data-audit-named="">{named.was ?? named.name}</span>
      {since.length > 0 && <span className="block text-caption text-secondary [overflow-wrap:anywhere]" data-audit-named-since="">{since.join(', ')}</span>}
    </>
  )
}

/** The target of an event in the list: its name, what it is and where; what has no name has its place, and else its number. */
export function AuditTarget({ event }: { event: AuditEventSummary }) {
  const { t } = useTranslation()
  const word = useTargetWord()
  const { target } = event
  if (!target) return <span className="text-foreground/65">—</span>
  const named = nameFor(event, target.id)
  const place = placeOf(event)
  if (named) return <Named named={named} kind={word(target.type)} place={place} />
  const isTheOne = ONE_OF_A_KIND.has(target.type)
  const name = place && (place.was ?? place.name)
  return (
    <>
      <span className="[overflow-wrap:anywhere]">{word(target.type)}</span>
      {/* There is one organisation, and a change of it names what was changed in it */}
      {name && <span className="block text-caption text-secondary [overflow-wrap:anywhere]" data-audit-named-since="">{isTheOne ? name : t('web.settings.audit.in', { name })}</span>}
      {!place && !isTheOne && <span className="block break-all font-mono text-secondary" data-audit-target-number="">{target.id}</span>}
    </>
  )
}

/** The same in the details: with its number below. */
export function AuditTargetInFull({ event }: { event: AuditEventSummary }) {
  const word = useTargetWord()
  const { target } = event
  if (!target) return <code className="font-mono text-caption">—</code>
  const named = nameFor(event, target.id)
  return (
    <>
      {named ? <Named named={named} kind={word(target.type)} place={placeOf(event)} /> : <span className="block font-medium">{word(target.type)}</span>}
      <code className="mt-0.5 block font-mono text-caption text-secondary">{`${target.type}:${target.id}`}</code>
    </>
  )
}

/** One that the filter proposes: two of the same name differ in what they are, and in when something happened to them. */
export function AuditThingOption({ thing }: { thing: AuditThing }) {
  const { t, i18n } = useTranslation()
  const word = useTargetWord()
  return <Named named={thing.named} kind={`${word(thing.type)}, ${t('web.settings.audit.filters.thingLast', { date: formatShortDateTime(thing.lastAt, i18n.language) })}`} />
}

/** What an action means, as the platform's list of actions says it: in English (`docs/cloud/audit-log.md`), so what it stands in says `lang="en"`. What stands between backticks is a name of the record. */
export function AuditMeans({ means }: { means: string }): ReactNode {
  return means.split('`').map((part, at) => (at % 2 === 0 ? <Fragment key={at}>{part}</Fragment> : <code key={at} className="font-mono text-caption">{part}</code>))
}

/** The numbers in the details that have a name, by the words before them: `whoId`, Mia Member. */
export function namesInDetails(event: AuditEventSummary): Array<{ key: string; id: string; named: AuditNamed }> {
  const found = new Map<string, { key: string; id: string; named: AuditNamed }>()
  const look = (value: unknown, key: string): void => {
    if (typeof value === 'string') {
      const named = nameFor(event, value)
      if (named && !found.has(`${key} ${value}`)) found.set(`${key} ${value}`, { key, id: value, named })
    } else if (Array.isArray(value)) for (const one of value) look(one, key)
    else if (value !== null && typeof value === 'object') for (const [name, one] of Object.entries(value)) look(one, name)
  }
  look(event.details, '')
  return [...found.values()]
}

export function AuditDetailNames({ names }: { names: ReturnType<typeof namesInDetails> }) {
  const { t } = useTranslation()
  return (
    <div className="border-b border-border px-3 py-3 sm:px-4" data-audit-detail-names="">
      <h4 className="mb-1.5 text-caption font-medium text-secondary">{t('web.settings.audit.namesInDetails')}</h4>
      <dl className="grid gap-x-4 gap-y-1.5 text-label-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        {names.map(({ key, id, named }) => (
          <Fragment key={`${key} ${id}`}>
            <dt className="[overflow-wrap:anywhere]"><code className="font-mono text-caption text-secondary">{key}</code></dt>
            <dd className="min-w-0"><Named named={named} /></dd>
          </Fragment>
        ))}
      </dl>
    </div>
  )
}
