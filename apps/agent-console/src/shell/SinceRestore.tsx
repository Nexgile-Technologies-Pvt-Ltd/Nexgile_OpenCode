/**
 * What people changed in an area after the moment to which the database went back (docs/agents/restore.md): what an operator looks at, and what the Runtime takes away
 * again by itself.
 */
import { useMemo } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import type { Answer } from '../api/client.ts'
import { plainWord, type TextKey, type Texts } from '../i18n/index.ts'
import { roleName } from '../people/words.ts'
import { useTexts } from '../state/console.tsx'
import { useOpened } from '../state/use-opened.ts'
import { Button } from '../ui/Button.tsx'
import { visible } from '../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { momentIn } from '../ui/time.ts'

type Changes = NonNullable<Answer<'recovery.get'>['changes']>
type Change = Changes['look']['list'][number]

/** So many rows are added at a time. */
const STEP = 50
const COLUMNS = ['what', 'who', 'at', 'now'] as const
/** Those that are about a role, and those that can be about everything. */
const OF_ROLES: ReadonlySet<string> = new Set(['role_given', 'role_taken'])
const OF_ALL: Readonly<Record<string, TextKey>> = {
  stop_set: 'restore.change.stop_set.all', stop_lifted: 'restore.change.stop_lifted.all', stop_planned: 'restore.change.stop_planned.all', stop_plan_deleted: 'restore.change.stop_plan_deleted.all',
}
const WORDS: Readonly<Record<Exclude<Change['kind'], 'settings_file' | 'person_back' | 'person_away' | 'person_here_again' | 'encryption_key' | 'help_opened' | 'help_refused' | 'help_ended' | 'help_looked'>, TextKey>> = {
  setting: 'restore.change.setting', rules: 'restore.change.rules', rules_ended: 'restore.change.rules_ended', role_given: 'restore.change.role_given',
  role_taken: 'restore.change.role_taken', key_made: 'restore.change.key_made', key_ended: 'restore.change.key_ended', secret_given: 'restore.change.secret_given',
  secret_removed: 'restore.change.secret_removed', old_secret_ended: 'restore.change.old_secret_ended', release: 'restore.change.release',
  chat_unlinked: 'restore.change.chat_unlinked', public_agent_closed: 'restore.change.public_agent_closed', public_agent_opened: 'restore.change.public_agent_opened',
  asked_changed: 'restore.change.asked_changed', asked_off: 'restore.change.asked_off', asked_on: 'restore.change.asked_on',
  identity_ended: 'restore.change.identity_ended', identity_changed: 'restore.change.identity_changed', account_taken_back: 'restore.change.account_taken_back',
  account_connected: 'restore.change.account_connected', access_taken_back: 'restore.change.access_taken_back', domain_forbidden: 'restore.change.domain_forbidden',
  domain_allowed: 'restore.change.domain_allowed', kinds_outside: 'restore.change.kinds_outside', front_forbidden: 'restore.change.front_forbidden',
  front_allowed: 'restore.change.front_allowed', traces_off: 'restore.change.traces_off', traces_on: 'restore.change.traces_on', stop_set: 'restore.change.stop_set',
  stop_lifted: 'restore.change.stop_lifted', stop_planned: 'restore.change.stop_planned', stop_plan_deleted: 'restore.change.stop_plan_deleted',
  release_retired: 'restore.change.release_retired', webhook_removed: 'restore.change.webhook_removed', webhook_off: 'restore.change.webhook_off',
  webhook_on: 'restore.change.webhook_on', webhook_changed: 'restore.change.webhook_changed', page_withdrawn: 'restore.change.page_withdrawn',
  page_approved: 'restore.change.page_approved', base_withdrawn: 'restore.change.base_withdrawn', base_approved: 'restore.change.base_approved',
  base_deleted: 'restore.change.base_deleted', base_texts_erased: 'restore.change.base_texts_erased', base_records_removed: 'restore.change.base_records_removed',
  hold_put: 'restore.change.hold_put', hold_ended: 'restore.change.hold_ended', no_said: 'restore.change.no_said', no_ended: 'restore.change.no_ended',
  case_deleted: 'restore.change.case_deleted', conversation_deleted: 'restore.change.conversation_deleted', memory_deleted: 'restore.change.memory_deleted',
  memory_objected: 'restore.change.memory_objected', request_received: 'restore.change.request_received', request_done: 'restore.change.request_done',
  kept_corrected: 'restore.change.kept_corrected', kept_deleted: 'restore.change.kept_deleted', named_secret_given: 'restore.change.named_secret_given',
  named_secret_old_ended: 'restore.change.named_secret_old_ended', named_secret_deleted: 'restore.change.named_secret_deleted',
}
const WHYS: Readonly<Record<string, TextKey>> = {
  run_open: 'restore.changes.to_do.run_open', held: 'restore.changes.look.held', last_administrator: 'restore.changes.look.last_administrator', not_known: 'restore.changes.look.not_known', refused: 'restore.changes.look.refused',
  others_may_ask: 'restore.changes.look.others_may_ask',
}
const OF_STATE = { done: 'restore.changes.done', to_do: 'restore.changes.to_do', look: 'restore.changes.look.state' } as const satisfies Record<Change['state'], TextKey>

/** A kind that a newer Runtime sends stands there as it is. */
function whatWords(texts: Texts, { kind, about, more }: Change): string {
  const { t } = texts
  if (about === null && Object.hasOwn(OF_ALL, kind)) return t(OF_ALL[kind]!)
  const name = about === null ? t('restore.change.gone') : visible(about)
  if (!Object.hasOwn(WORDS, kind)) return [plainWord(kind), about === null ? '' : name].filter(Boolean).join(' ')
  return t(WORDS[kind as keyof typeof WORDS], { name, more: more === null ? '' : OF_ROLES.has(kind) ? roleName(texts, more) : visible(more) })
}
function whoWords({ t }: Texts, { kind, name }: Change['by']): string {
  const known = name === null ? t('restore.change.gone') : visible(name)
  return kind === 'program' ? t('restore.changes.by.program') : kind === 'person' ? known : t(kind === 'server' ? 'restore.changes.by.server' : 'restore.changes.by.access_key', { name: known })
}
const stateWords = ({ t }: Texts, { state, why }: Change): string => t(why !== null && Object.hasOwn(WHYS, why) ? WHYS[why]! : OF_STATE[state])

export function SinceRestore({ changes: { isRead, unreadable, look, again }, timeZone }: { changes: Changes; timeZone: string }) {
  const { t } = useTexts()
  return (
    <>
      {!isRead && <p className="mt-2 max-w-prose">{t('restore.changes.not_read')}</p>}
      {unreadable > 0 && <p className="mt-2 max-w-prose">{t('restore.changes.unreadable', { count: unreadable })}</p>}
      {look.count > 0 && <Listed of="look" {...look} timeZone={timeZone} />}
      {again.count > 0 && <Listed of="again" {...again} timeZone={timeZone} />}
    </>
  )
}

function Listed({ of, count, list, timeZone }: Changes['look'] & { of: 'look' | 'again'; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const [soMany, setShown] = useOpened(`restored-${of}`, STEP)
  const shown = useLinesShown(soMany)
  const columns = useMemo(() => COLUMNS.map((id) => ({ id, name: t(`restore.changes.${id}`) })), [t])
  const title = t(`restore.changes.${of}`, { count })
  return (
    <details className="mt-2">
      <summary className="min-h-8 cursor-pointer font-medium">{title}</summary>
      <div className="mt-2 space-y-2 text-foreground">
        <p className="max-w-prose">{t(`restore.changes.${of}.more`)}</p>
        <Table label={title} columns={columns}>
          {list.slice(0, shown).map((change, number) => (
            <Row key={number}>
              <RowName className="font-medium wrap-anywhere">{whatWords(texts, change)}</RowName>
              <Cell of="who">
                <span className="wrap-anywhere">{whoWords(texts, change.by)}</span>
              </Cell>
              <Cell of="at">{momentIn(language, Date.parse(change.at), timeZone)}</Cell>
              <Cell of="now">{stateWords(texts, change)}</Cell>
            </Row>
          ))}
        </Table>
        {shown < list.length ? <Button onClick={() => setShown(shown + STEP)}>{t('restore.since.further')}</Button> : count > list.length && <p>{t('restore.changes.cut', { count: list.length })}</p>}
      </div>
    </details>
  )
}
