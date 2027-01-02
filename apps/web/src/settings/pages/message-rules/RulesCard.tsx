/** **Before a message goes to a model** (CTL-13): each rule with what it looks for, what happens then and how often it did in the last seven days. */
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, Pencil, ShieldCheck, Trash2 } from 'lucide-react'
import type { MessageRule, MessageRuleList, MessageRuleMade } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatList, formatNumber, startSentence } from '../../../format'
import { guidePath } from '../../../guides/guides'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { shortName } from '../../../shell/display'
import { ShellLink } from '../../../shell/ShellLink'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsDialog } from '../../components/SettingsDialog'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { ToldValue, ToldValues } from '../../components/ToldValues'
import { useSettled } from '../../components/use-settled'
import { matching, whatWords } from './model'
import { ThenPill } from './parts'
import { isChangedMeanwhile, ruleProblem } from './problems'
import { RuleDialog } from './RuleDialog'

const LINK = 'font-medium text-accent underline underline-offset-4'
/** One that stands alone has room for a thumb. */
const LONE_LINK = `${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`
const ICON_BUTTON = 'inline-grid size-9 place-items-center rounded-md text-secondary outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent max-sm:size-11 pointer-coarse:size-11'
const NUMBER_BUTTON = 'min-h-9 rounded-md text-start underline decoration-border underline-offset-4 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11'
const SEARCH_MS = 150
/** From so many on there is a search. */
const SEARCH_FROM = 8
const ROWS_SHOWN = 50

type Open = { kind: 'add' } | { kind: 'change' | 'delete' | 'secret'; id: string }

export interface RulesCardProps {
  orgId: string
  list: MessageRuleList
  /** Reads the list again, behind what is shown. */
  onRefresh(): void
  onRule(made: MessageRuleMade): void
  onGone(ruleId: string): void
  /** Shows what a rule found, in the record. */
  onShowHits(rule: MessageRule): void
  /** Where the card stands on another page: the page with the record and what counts for all rules. */
  wholeHref?: string
}

export function RulesCard({ orgId, list, onRefresh, onRule, onGone, onShowHits, wholeHref }: RulesCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [open, setOpen] = useState<Open | null>(null)
  const [secret, setSecret] = useState<{ name: string; secret: string } | null>(null)
  const [said, setSaid] = useState('')
  const [text, setText] = useState('')
  const [shown, setShown] = useMoreLines(ROWS_SHOWN)
  const search = useSettled(text, SEARCH_MS)
  const found = useMemo(() => matching(list.items, search, t, locale), [list.items, search, t, locale])
  const items = useMemo(() => found.slice(0, shown), [found, shown])
  const count = list.items.length
  const isFull = count >= list.limit
  const act = useRef({ onShowHits, open: (next: Open) => { setSaid(''); setOpen(next) } })
  act.current.onShowHits = onShowHits

  const columns = useMemo<SettingsColumn<MessageRule>[]>(() => [
    {
      key: 'what',
      header: t('web.settings.messages.column.what'),
      className: 'align-top',
      cell: (rule) => <What rule={rule} />,
    },
    {
      key: 'then',
      header: t('web.settings.messages.column.then'),
      wideOnly: 'small-table',
      className: 'align-top',
      cell: (rule) => <ThenPill then={rule.then} isOff={!rule.on} />,
    },
    {
      key: 'week',
      header: <span className="whitespace-nowrap">{t('web.settings.messages.column.week')}</span>,
      wideOnly: 'small-table',
      className: 'align-top py-1',
      cell: (rule) => <Week rule={rule} onShow={() => act.current.onShowHits(rule)} />,
    },
    {
      key: 'do',
      header: <span className="sr-only">{t('web.settings.messages.column.actions')}</span>,
      className: 'py-1 text-end align-top sm:whitespace-nowrap',
      cell: ({ id, name, what }) => (
        <>
          {what.kind === 'service' && (
            <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.messages.newSecretOf', { name })} title={t('web.settings.messages.newSecret')} onClick={() => act.current.open({ kind: 'secret', id })} data-rule-secret={name}>
              <KeyRound aria-hidden="true" className="size-4" />
            </button>
          )}
          <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.messages.changeOf', { name })} title={t('web.settings.messages.change')} onClick={() => act.current.open({ kind: 'change', id })} data-rule-change={name}>
            <Pencil aria-hidden="true" className="size-4" />
          </button>
          <button type="button" className={ICON_BUTTON} aria-label={t('web.settings.messages.deleteOf', { name })} title={t('web.settings.messages.delete')} onClick={() => act.current.open({ kind: 'delete', id })} data-rule-delete={name}>
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        </>
      ),
    },
  ], [t])

  const one = open && open.kind !== 'add' ? list.items.find((rule) => rule.id === open.id) : undefined
  const failed = (error: unknown) => {
    if (isChangedMeanwhile(error)) onRefresh()
    return ruleProblem(error)
  }
  const saved = (made: MessageRuleMade, words: string) => {
    onRule(made)
    setOpen(null)
    if (made.secret) setSecret({ name: made.rule.name, secret: made.secret })
    setSaid(words)
  }
  const adding = (
    <SecondaryButton className="max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => act.current.open({ kind: 'add' })} disabled={isFull} data-rule-add="">{t('web.settings.messages.add')}</SecondaryButton>
  )
  return (
    <SettingsCard id="settings-messages" icon={ShieldCheck} title={t('web.settings.messages.cardTitle')} subtitle={t('web.settings.messages.cardHint')} toolbar={count > 0 ? adding : undefined}>
      <span role="status" data-press-result="" className={said ? 'text-label-sm text-secondary' : 'sr-only'} data-rules-said="">{said}</span>
      {list.notHeld.count > 0 && <NotHeld list={list} locale={locale} />}
      {count >= SEARCH_FROM && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ListSearch label={t('web.settings.messages.search')} value={text} onChange={(next) => { setText(next); setShown(ROWS_SHOWN) }} />
          <span role="status" className="text-label-sm text-secondary" data-rules-found={found.length}>
            {search.trim() ? t('web.settings.messages.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(count) }) : t('web.settings.messages.count', { count, number: formatNumber(count) })}
          </span>
        </div>
      )}
      <SettingsTable
        name="message-rules"
        className="@container"
        caption={t('web.settings.messages.caption')}
        columns={columns}
        snapshot={{ items, status: 'ready', error: null, hasMore: found.length > items.length, loadingMore: false }}
        rowKey={(rule: MessageRule) => rule.id}
        rowLabel={(rule) => rule.name}
        emptyText={count > 0
          ? t('web.settings.table.noMatch')
          : <ListEmpty icon={ShieldCheck} title={t('web.settings.messages.empty')}><span className="flex flex-col items-center gap-3"><span>{t('web.settings.messages.emptyHint')}</span>{adding}</span></ListEmpty>}
        onLoadMore={() => setShown((n) => n + ROWS_SHOWN)}
        onRetry={() => {}}
      />
      {isFull && <p className="text-label-sm text-secondary">{t('web.settings.messages.problem.tooManyRules', { max: formatNumber(list.limit) })}</p>}
      <p className="flex flex-wrap gap-x-4 gap-y-2 text-label-sm">
        {wholeHref && <ShellLink href={wholeHref} className={LONE_LINK} data-rules-whole="">{t('web.settings.messages.whole')}</ShellLink>}
        <a href={guidePath('message-rules')} target="_blank" rel="noreferrer noopener" className={LONE_LINK} data-rules-guide="">{t('web.settings.messages.guide')}</a>
      </p>

      {(open?.kind === 'add' || (open?.kind === 'change' && one)) && (
        <RuleDialog
          key={open.kind === 'add' ? 'add' : open.id} orgId={orgId} list={list} rule={one ?? null} onStale={onRefresh} onClose={() => setOpen(null)}
          onSaved={(made) => saved(made, t(one ? 'web.settings.messages.said.changed' : 'web.settings.messages.said.added', { name: shortName(made.rule.name, 60) }))}
        />
      )}
      {open?.kind === 'delete' && one && (
        <ConfirmDialog
          name="message-rule-delete"
          danger
          title={t('web.settings.messages.deleteTitle', { name: shortName(one.name, 60) })}
          description={<p>{t('web.settings.messages.deleteText')}</p>}
          confirmLabel={t('web.settings.messages.delete')}
          busyLabel={t('web.settings.messages.deleting')}
          describe={failed}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            await platform.call('messageRules.delete', { params: { orgId, ruleId: one.id }, query: { expectedVersion: one.version } })
            onGone(one.id)
            setOpen(null)
            setSaid(t('web.settings.messages.said.deleted', { name: shortName(one.name, 60) }))
          }}
        />
      )}
      {open?.kind === 'secret' && one && (
        <ConfirmDialog
          name="message-rule-secret"
          title={t('web.settings.messages.secretTitle', { name: shortName(one.name, 60) })}
          description={<p>{t('web.settings.messages.secretText', { ends: one.service?.secretEnds ?? '' })}</p>}
          confirmLabel={t('web.settings.messages.newSecret')}
          busyLabel={t('web.settings.network.saving')}
          describe={failed}
          onClose={() => setOpen(null)}
          onConfirm={async () => saved(await platform.call('messageRules.newSecret', { params: { orgId, ruleId: one.id }, body: { expectedVersion: one.version } }), t('web.settings.messages.said.secret'))}
        />
      )}
      {/* shown this once: nothing here keeps it */}
      {secret && (
        <SettingsDialog
          name="message-rule-told" wide title={t('web.settings.messages.secretTold', { name: shortName(secret.name, 60) })} description={<p>{t('web.settings.messages.secretOnce')}</p>} onClose={() => setSecret(null)}
          onSubmit={() => setSecret(null)} actions={<SecondaryButton type="submit">{t('web.settings.messages.secretDone')}</SecondaryButton>}
        >
          <ToldValues><ToldValue name="secret" label={t('web.settings.messages.secretLabel')} value={secret.secret} copy /></ToldValues>
          <p className="text-label-sm"><a href={`${guidePath('message-rules')}#your-own-checking-service`} target="_blank" rel="noreferrer noopener" className={LINK}>{t('web.settings.messages.secretGuide')}</a></p>
        </SettingsDialog>
      )}
    </SettingsCard>
  )
}

/** What the rule looks for; its own name under it, as people read it who are refused, unless the first line says the same. */
function What({ rule }: { rule: MessageRule }) {
  const { t, i18n } = useTranslation()
  const { text, parts, more } = whatWords(rule.what, t, (words) => formatList(words, { locale: i18n.language || 'en', type: 'conjunction', style: 'narrow' }))
  const isSaid = rule.name.toLowerCase() === text.toLowerCase()
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-rule={rule.name}>
      <span dir="auto" className="wrap-anywhere">
        {startSentence(text)}
        {parts.map((part, i) => <span key={i}>{i > 0 && ', '}{i === 0 && ' '}<code className="font-mono text-caption">{part}</code></span>)}
        {more > 0 && ` ${t('web.settings.messages.what.more', { count: more, number: formatNumber(more) })}`}
      </span>
      {(!isSaid || rule.set) && (
        <span className="text-secondary wrap-anywhere">
          {!isSaid && <bdi>{rule.name}</bdi>}
          {!isSaid && rule.set && ' · '}
          {rule.set && <span data-rule-in-set={rule.set.name}>{t('web.settings.messages.inSet', { name: rule.set.name })}</span>}
        </span>
      )}
      {/* a phone has room for this column and the buttons */}
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-secondary @lg:hidden"><ThenPill then={rule.then} isOff={!rule.on} /><WeekWords rule={rule} /></span>
    </span>
  )
}

function WeekWords({ rule }: { rule: MessageRule }) {
  const { t } = useTranslation()
  if (!rule.service) return t('web.settings.messages.week.found', { count: rule.week, number: formatNumber(rule.week) })
  return rule.service.averageMs === null
    ? t('web.settings.messages.week.noCalls')
    : t('web.settings.messages.week.service', { ms: formatNumber(rule.service.averageMs), failed: formatNumber(rule.service.failed), count: rule.service.failed })
}

function Week({ rule, onShow }: { rule: MessageRule; onShow(): void }) {
  const { t } = useTranslation()
  const words = rule.service ? <WeekWords rule={rule} /> : formatNumber(rule.week)
  if (rule.week === 0) return <span className={`inline-flex min-h-9 items-center ${rule.service ? 'text-secondary' : ''}`} data-rule-week={0}>{words}</span>
  return (
    <button type="button" className={NUMBER_BUTTON} aria-label={t('web.settings.messages.week.show', { name: rule.name, count: rule.week, number: formatNumber(rule.week) })} onClick={onShow} data-rule-week={rule.week}>
      {words}
    </button>
  )
}

function NotHeld({ list: { notHeld }, locale }: { list: MessageRuleList; locale: string }) {
  const { t } = useTranslation()
  const names = notHeld.first.map(({ name }) => shortName(name, 60))
  const more = notHeld.count - names.length
  return (
    <Notice tone="info">
      <span data-rules-not-held={notHeld.count}>
        {t('web.settings.messages.notHeld', {
          count: notHeld.count, number: formatNumber(notHeld.count), names: formatList(more > 0 ? [...names, t('web.settings.messages.notHeldMore', { count: more, number: formatNumber(more) })] : names, { locale }),
        })}
      </span>
    </Notice>
  )
}
