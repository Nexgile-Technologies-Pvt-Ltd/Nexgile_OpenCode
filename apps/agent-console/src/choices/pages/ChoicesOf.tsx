/** Which connections of the area stand behind one name of a package, who may choose each, and how an administrator changes it: a card on the page of a start, and on the page of all choices. */
import { type ReactNode, useId } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { type AllChoices, type NameWithChoices, type Possible, settingOf } from '../setting.ts'
import { leadsApart, TONES, whoWords } from '../words.ts'
import { ChoiceDialog, type ChoiceDialogProps, TakeAway } from './ChoiceDialog.tsx'
import { useFound } from './found.tsx'

/** Everything that the card needs of the page around it. */
export interface Around {
  area: AreaOfMe
  me: { id: string }
  all: AllChoices
  shared: ReturnType<typeof useSettings>['shared'] | null
}

/** The choices of the area, and for an administrator what changes them. */
export function useChoices(area: AreaOfMe) {
  return useAnswer('connection_choices.list', { params: { area: area.id } })
}

/** `null` in place of the way to change them: this person only reads. */
export function WithSettings({ children, ...props }: { area: AreaOfMe; me: { id: string }; refresh(): void; mayChange: boolean; children(shared: Around['shared']): ReactNode }) {
  return props.mayChange && maySee({ needs: 'settings.set' }, props.area.roles) ? <Changing {...props}>{children}</Changing> : children(null)
}
function Changing({ area, me, refresh, children }: Omit<Parameters<typeof WithSettings>[0], 'mayChange'>) {
  return children(useSettings(area, me, refresh).shared)
}

const stub = (name: string): NameWithChoices['setting'] => ({ name, value: null, from: 'nothing', file: null, may: 'free', second: 'looser', forRuns: 'kept', change: null, problem: null })

/** For the buttons of one name. */
function dialogsOf({ area, all, shared }: Around, of: NameWithChoices | Possible, name: string): Omit<ChoiceDialogProps, 'choice'> | null {
  if (shared === null) return null
  const setting = 'setting' in of ? of.setting : stub(settingOf(of))
  return setting.may === 'free' ? { ...shared, area: area.id, setting, of, name, all } : null
}

/** An administrator has asked for a change of it, and another one has to agree. */
function Waiting({ area, shared, name }: Pick<Around, 'area' | 'shared'> & { name: string }) {
  const { t } = useTexts()
  if (!shared?.proposals.some((one) => one.name === name)) return null
  return (
    <Notice>
      <span id={waitsId(name)}>{t('changes.waits')}</span>{' '}
      <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">{t('choices.toChanges')}</Link>
    </Notice>
  )
}

/**
 * `isAlone`: a small card beside a start of this package, whose form has the names, the addresses and the states already. It does not say which package it is,
 * and what changes a choice is on the page of all choices.
 */
export function ChoicesOf({ of, isAlone = false, level = 2, ...around }: Around & { of: NameWithChoices; isAlone?: boolean; level?: 2 | 3 }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const Heading = `h${level}` as const
  const { title, connection, package: from, packageTitle, choices, usual, starts, isUnused, isWaiting, setting } = of
  const name = visible(title ?? connection)
  const dialogs = dialogsOf(around, of, name)
  const { shown, field, more } = useFound(choices, name)
  const hasButtons = dialogs !== null && !isAlone
  const leadsWords = leadsApart(texts, choices.map((one) => one.leadsTo))
  const titleOf = (key: string): string => visible(choices.find((one) => one.key === key)?.title ?? key)
  const columns = [
    { id: 'key', name: t('choices.column.key'), ...(isAlone && { className: 'w-[30%]' }) }, { id: 'leads', name: t('choices.column.leads'), ...(isAlone && { className: 'w-[34%]' }) }, { id: 'for', name: t('choices.column.for'), ...(!isAlone && { className: 'w-[26%]' }) },
    ...(hasButtons ? [{ id: 'do', name: t('choices.column.do'), isUnseen: true }] : []),
  ]
  return (
    <section aria-labelledby={id} data-choices={`${from}.${connection}`} className="min-w-0 space-y-3 rounded-lg border bg-paper px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <Heading id={id} className="text-label-lg font-semibold wrap-anywhere">{t('choices.of', { name: visible(connection) })}</Heading>
          {!isAlone && <p className="text-label wrap-anywhere text-secondary">{t('choices.of.package', { title: visible(packageTitle ?? from) })}</p>}
        </div>
        {dialogs && <ChoiceDialog {...dialogs} choice={null} />}
      </div>
      <Waiting area={around.area} shared={around.shared} name={setting.name} />
      {isUnused && <Notice>{t(packageTitle === null ? 'choices.unused.package' : 'choices.unused')}</Notice>}
      {isWaiting && !isAlone && <p className="text-label text-secondary">{t('choices.waiting')}</p>}
      {field}
      <Table label={t('choices.of', { name: visible(connection) })} columns={columns} look={hasButtons ? 'few' : isAlone ? 'tiny' : 'short'} isInCard>
        {shown.map(({ key, title: words, leadsTo, for: who }) => (
          <Row key={key} data-choice={key}>
            <RowName>
              <span className="font-mono text-mono-ui wrap-anywhere">{key}</span>
              {words !== key && !isAlone && <span className="block text-label wrap-anywhere text-secondary">{visible(words)}</span>}
              {key === usual && <span className="block text-label text-secondary">{t('choices.usual')}</span>}
            </RowName>
            <Cell of="leads">
              {isAlone && leadsTo.kind !== null ? <span className="wrap-anywhere">{visible(leadsTo.connection)}</span> : (
                <span className="flex items-baseline gap-1.5">
                  <Dot tone={TONES[leadsTo.state]} className="translate-y-[-1px]" />
                  <span className="min-w-0 wrap-anywhere">
                    {leadsWords(leadsTo)}
                    <span className="block text-secondary">{t(`choices.state.${leadsTo.state}`)}</span>
                  </span>
                </span>
              )}
            </Cell>
            <Cell of="for">{whoWords(texts, who) ?? t('choices.for.all')}</Cell>
            {hasButtons && (
              <Cell>
                <span className="flex flex-wrap gap-2 [&>button]:whitespace-nowrap">
                  <ChoiceDialog {...dialogs} choice={key} />
                  <TakeAway {...dialogs} choice={key} />
                </span>
              </Cell>
            )}
          </Row>
        ))}
      </Table>
      {more}
      <div className="space-y-1 text-label">
        <p>{usual === null ? t('choices.noUsual') : t('choices.usual.is', { choice: titleOf(usual) })}</p>
        {Object.entries(starts).map(([start, key]) => <p key={start} className="wrap-anywhere text-secondary">{t('choices.starts.is', { start: visible(start), choice: titleOf(key) })}</p>)}
        {dialogs && isAlone && <p><Link to={`${areaPath(around.area.id, 'connections')}?list=choices`} className="text-link underline underline-offset-2 hover:no-underline">{t('choices.toAll')}</Link></p>}
      </div>
    </section>
  )
}

/** A name for which the area has only the connection of the package yet. */
export function NoChoicesYet({ of, ...around }: Around & { of: Possible }) {
  const { t } = useTexts()
  const { package: from, packageTitle, connection, isWaiting } = of
  const name = visible(connection)
  const dialogs = dialogsOf(around, of, name)
  const setting = settingOf(of)
  const isLeft = around.shared?.proposals.some((one) => one.name === setting)
  return (
    <li data-choices={`${from}.${connection}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <span className="min-w-0 wrap-anywhere">
        <span className="font-medium">{name}</span> <span className="text-label text-secondary">{t('choices.of.package', { title: visible(packageTitle ?? from) })}</span>
        {isWaiting && <span className="block text-label text-secondary">{t('choices.waiting')}</span>}
      </span>
      {isLeft ? <Waiting area={around.area} shared={around.shared} name={setting} /> : dialogs && <ChoiceDialog {...dialogs} choice={null} />}
    </li>
  )
}
