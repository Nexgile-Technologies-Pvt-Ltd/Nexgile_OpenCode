/**
 * The topics that every project's documents are checked for, `/o/:orgSlug/specs/topics` (SCP-12): the product's, by the
 * kinds of system they matter for, and the organisation's own. Every member reads them; Owners and Admins add topics of
 * their own, change and delete them. The product's topics stay as they are: what does not matter is said in a project.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { roleAllows, type OwnTopic, type OwnTopicList, type PlatformClient } from '@nexgile/platform-client'
import { QUALITY_SYSTEMS, type QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { formatDate } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellTitle } from '../../shell/titles'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import { SYSTEM_KEYS } from '../quality/labels'
import { topicsProblem } from './model'
import { OwnTopicDialog } from './OwnTopicDialog'

type Client = Pick<PlatformClient, 'call'>
type Dialog = { kind: 'add' } | { kind: 'change' | 'delete'; topic: OwnTopic } | null

interface Words {
  name: string
  question: string
  examples: readonly string[]
  systems: readonly QualitySystem[]
}

function TopicWords({ topic, children, ...attributes }: { topic: Words; children?: React.ReactNode } & { 'data-org-topic': string }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-4 text-label-sm sm:px-5" {...attributes}>
      <h3 className="text-label font-semibold wrap-anywhere" dir="auto">{topic.name}</h3>
      <p className="wrap-anywhere" dir="auto">{topic.question}</p>
      <ul className="ms-4 list-disc text-foreground/70">
        {topic.examples.map((example, i) => <li key={i} className="wrap-anywhere" dir="auto">{example}</li>)}
      </ul>
      <p className="text-foreground/70 wrap-anywhere">{t('specs.quality.entries.for', { systems: topic.systems.map((s) => t(SYSTEM_KEYS[s])).join(', ') })}</p>
      {children}
    </li>
  )
}

/** The list without its reads and dialogs (unit tests render it with `react-dom/server`). */
export function OwnTopicsView({ value, system, mayManage, onSystem, onAdd, onChange, onDelete }: {
  value: OwnTopicList
  system: QualitySystem | ''
  mayManage: boolean
  onSystem(system: QualitySystem | ''): void
  onAdd(): void
  onChange(topic: OwnTopic): void
  onDelete(topic: OwnTopic): void
}) {
  const { t } = useTranslation()
  const manage = mayManage && value.enabled
  const fits = (systems: readonly QualitySystem[]) => system === '' || systems.includes(system)
  const own = value.own.filter((o) => fits(o.topic.systems))
  const product = value.product.filter((p) => fits(p.systems))
  return (
    <>
      {!value.enabled && <Notice tone="info">{t('specs.topics.off')}</Notice>}
      <div className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-end justify-between gap-3 p-4`}>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="topics-system" className="text-label-sm font-medium">{t('specs.quality.kindOfSystem')}</label>
          <select id="topics-system" value={system} onChange={(event) => onSystem(event.target.value as QualitySystem | '')} className={SPECS_FIELD} data-org-topics-system="">
            <option value="">{t('specs.quality.entries.everySystem')}</option>
            {QUALITY_SYSTEMS.map((s) => <option key={s} value={s}>{t(SYSTEM_KEYS[s])}</option>)}
          </select>
        </div>
        <p className="me-auto pb-3 text-label-sm text-foreground/70" role="status" data-org-topics-count={own.length + product.length}>{t('specs.topics.own.count', { count: own.length + product.length })}</p>
        {manage && <PrimaryButton onClick={onAdd} data-org-topic-add="">{t('specs.topics.own.add')}</PrimaryButton>}
      </div>
      <section aria-labelledby="own-topics-title" className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-org-topics="own">
        <h2 id="own-topics-title" tabIndex={-1} className="border-b border-border px-4 py-3 text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-accent sm:px-5">{t('specs.topics.own.heading')}</h2>
        {own.length === 0 ? (
          <p className="px-4 py-4 text-label-sm text-foreground/70 sm:px-5" data-org-topics-none="">{t(value.own.length > 0 ? 'specs.topics.own.noneForSystem' : manage ? 'specs.topics.own.noneYet' : 'specs.topics.own.none')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {own.map((o) => (
              <TopicWords key={o.id} topic={o.topic} data-org-topic={o.id}>
                {o.topic.words.length > 0 && <p className="text-foreground/70 wrap-anywhere" dir="auto">{t('specs.topics.own.wordsAre', { words: o.topic.words.join(', ') })}</p>}
                <p className="text-foreground/70">{t('specs.quality.entries.changedBy', { name: o.updatedByName ?? t('specs.members.unnamed'), date: formatDate(o.updatedAt) })}</p>
                {manage && (
                  <div className="flex flex-wrap gap-2">
                    <SecondaryButton onClick={() => onChange(o)} aria-label={t('specs.quality.entries.changeOf', { name: o.topic.name })} data-org-topic-change="">{t('specs.quality.entries.change')}</SecondaryButton>
                    <SecondaryButton onClick={() => onDelete(o)} aria-label={t('specs.quality.entries.deleteOf', { name: o.topic.name })} data-org-topic-delete="">{t('specs.quality.entries.delete')}</SecondaryButton>
                  </div>
                )}
              </TopicWords>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="product-topics-title" className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-org-topics="product">
        <h2 id="product-topics-title" className="border-b border-border px-4 py-3 text-lg font-semibold tracking-tight sm:px-5">{t('specs.topics.own.product')}</h2>
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {product.map((p) => <TopicWords key={p.id} topic={p} data-org-topic={p.id} />)}
        </ul>
      </section>
    </>
  )
}

export default function OwnTopicsPage({ client = platform }: { client?: Client }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId } = org
  useShellTitle('specs.topics.own.title')
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: OwnTopicList } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [system, setSystem] = useState<QualitySystem | ''>('')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [said, setSaid] = useState('')
  const reads = useRef(0)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.ownTopics.list', { params: { orgId } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])

  // the button that was pressed went with the deleted topic: the focus goes to the list's heading
  useEffect(() => {
    if (said !== '' && document.activeElement === document.body) document.getElementById('own-topics-title')?.focus()
  }, [state, said])

  const changed = (words: string, apply: (own: readonly OwnTopic[]) => OwnTopic[]) => {
    reads.current += 1
    setState((now) => (now.status === 'ready' ? { status: 'ready', value: { ...now.value, own: apply(now.value.own) } } : now))
    setDialog(null)
    setSaid(words)
  }

  return (
    <SpecsScreen orgSlug={org.slug} title={t('specs.topics.own.title')} description={t('specs.topics.own.intro')} data-org-topics-page="">
      <p className="sr-only" aria-live="polite" data-org-topics-said="">{said}</p>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.topics.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={topicsProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <OwnTopicsView
          value={state.value}
          system={system}
          mayManage={roleAllows(org.role, 'org.update')}
          onSystem={setSystem}
          onAdd={() => setDialog({ kind: 'add' })}
          onChange={(topic) => setDialog({ kind: 'change', topic })}
          onDelete={(topic) => setDialog({ kind: 'delete', topic })}
        />
      )}
      {(dialog?.kind === 'add' || dialog?.kind === 'change') && (
        <OwnTopicDialog
          client={client}
          orgId={orgId}
          topic={dialog.kind === 'change' ? dialog.topic : null}
          onSaved={(saved) => changed(t('specs.topics.own.saved'), (own) => (own.some((o) => o.id === saved.id) ? own.map((o) => (o.id === saved.id ? saved : o)) : [...own, saved]))}
          onStale={() => void load()}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          name="own-topic-delete"
          danger
          title={t('specs.quality.entries.deleteTitle', { name: dialog.topic.topic.name })}
          description={<p>{t('specs.topics.own.deleteIntro')}</p>}
          confirmLabel={t('specs.quality.entries.delete')}
          busyLabel={t('specs.topics.own.deleting')}
          describe={topicsProblem}
          onConfirm={async () => {
            const { id } = dialog.topic
            try {
              await client.call('specs.ownTopics.delete', { params: { orgId, topicId: id } })
            } catch (error) {
              // gone already: what the person asked for is so
              if (!topicsProblem(error).stale) throw error
            }
            changed(t('specs.topics.own.deleted'), (own) => own.filter((o) => o.id !== id))
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </SpecsScreen>
  )
}
