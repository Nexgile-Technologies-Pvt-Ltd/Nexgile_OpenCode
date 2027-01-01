/** Who may do what with a knowledge base, in words, and the ways to change it for whoever looks after it. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { asOnePath, basesPath } from '../address.ts'
import { changedIn, differentIn, rolesIn, type SettingName, settingsOf, type Written, writtenOf, type Wrong, wrongIn } from '../settings.ts'
import { type Allowed, allowedIn, makerName, type OneBase, standsOutside } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { SeeIndex } from './IndexPlace.tsx'
import { Refused } from './Refused.tsx'
import { AccessFields, ApprovalField, AsOneFields, NameFields, OwnerField, RuleFields, useChoices, WritersField } from './SettingsFields.tsx'

const MAY: Record<Allowed['who'], TextKey> = {
  owner: 'bases.may.owner', editors: 'bases.may.editors', searchers: 'bases.may.searchers', agents: 'bases.may.agents', everyAgent: 'bases.may.agents', writers: 'bases.may.writers', administrator: 'bases.may.administrator', watchers: 'bases.may.watchers', others: 'bases.may.others',
}
/** `it-team, help-desk`, `it-lead (owner)`, `Everybody else`. */
function whoText({ t, language }: Texts, { who, roles }: Allowed): string {
  const names = new Intl.ListFormat(language, { type: 'unit' }).format(roles.map(visible))
  if (who === 'owner') return t('bases.who.owner', { role: names })
  if (who === 'agents' || who === 'writers') return t(`bases.who.${who}`, { count: roles.length, packages: names })
  return who === 'everyAgent' ? t('bases.who.everyAgent') : who === 'others' ? t('bases.who.others') : names
}

export function WhoMay(of: OfBase) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { area, base } = of
  const { may, labels, examples, needsApproval, forTests, keepDays, madeBy, madeAt, timeZone, users, writers } = base
  const hasVersions = !standsOutside(base) || base.latest > 0
  const [brings, search] = [users.filter((one) => one.brings), users.filter((one) => !one.brings)]
  // whoever comes by a label does not when somebody takes it away
  const named = search.filter(({ label }) => label === undefined)
  // a release that is active asks for it, and nobody has said yes: the two do not stand under one name
  const [bring, wait] = [brings.filter((one) => writers.includes(one.package)), brings.filter((one) => !writers.includes(one.package))]
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="min-w-0 text-label-lg font-semibold wrap-anywhere">
          {t('bases.who', { title: visible(base.title) })}
        </h2>
        {may.set && (
          <div className="flex flex-wrap gap-2">
            <Change {...of} />
            <Delete {...of} />
          </div>
        )}
      </div>
      <div data-tour-at="who">
        <Table label={t('bases.who', { title: visible(base.title) })} columns={[{ id: 'who', name: t('bases.who.column'), className: 'sm:w-2/5' }, { id: 'may', name: t('bases.may.column') }]}>
          {allowedIn(base).map((one) => (
            <Row key={one.who} data-who={one.who}>
              <RowName className="@max-xl:font-medium">{whoText(texts, one)}</RowName>
              <Cell>{t(one.who === 'administrator' && one.may?.search ? 'bases.may.administratorReads' : one.who === 'owner' && one.may?.give ? 'bases.may.ownerGives' : MAY[one.who])}</Cell>
            </Row>
          ))}
        </Table>
      </div>
      <p className="mt-2 max-w-prose text-label text-secondary">{t(standsOutside(base) ? 'bases.who.outside' : 'bases.who.documents')}</p>
      <dl className="mt-6 grid max-w-3xl gap-x-6 gap-y-2 text-label sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        {labels.length > 0 && (
          <Fact name={t('bases.form.labels')}>
            {labels.map((label, at) => (
              <span key={label}>
                {at > 0 && ', '}
                <Link to={asOnePath(area.id, { label })} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                  {label}
                </Link>
              </span>
            ))}
          </Fact>
        )}
        {examples.length > 0 && (
          <Fact name={t('bases.form.examples')}>
            {examples.map((question) => (
              <span key={question} dir="auto" className="block">
                {visible(question)}
              </span>
            ))}
          </Fact>
        )}
        {hasVersions && <Fact name={t('bases.fact.approval')}>{t(needsApproval ? 'bases.fact.approval.yes' : 'bases.fact.approval.no')}</Fact>}
        <Fact name={t('bases.fact.tests')}>{t(forTests ? 'bases.fact.tests.yes' : 'bases.fact.tests.no')}</Fact>
        {hasVersions && <Fact name={t('bases.fact.keeps')}>{t('bases.fact.keeps.days', { count: keepDays })}</Fact>}
        {named.length > 0 && <Fact name={t('bases.fact.users')}>{namesOf(texts, named)}</Fact>}
        {[...Map.groupBy(search, ({ label }) => label)].map(([label, those]) => label !== undefined && <Fact key={label} name={t('bases.fact.usersByLabel', { label })}>{namesOf(texts, those)}</Fact>)}
        {bring.length > 0 && <Fact name={t('bases.fact.bring')}>{namesOf(texts, bring)}</Fact>}
        {wait.length > 0 && <Fact name={t('bases.fact.wouldBring')}>{namesOf(texts, wait)}</Fact>}
        <Fact name={t('bases.fact.made')}>{t('bases.byAt', { who: makerName(texts, madeBy), at: momentIn(language, Date.parse(madeAt), timeZone) })}</Fact>
      </dl>
    </section>
  )
}

const namesOf = ({ language }: Texts, users: OneBase['users']): string => new Intl.ListFormat(language, { type: 'unit' }).format(users.map(({ title, id, kind }) => (kind === 'package' ? visible(title) : `${visible(title)} (${id})`)))

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-secondary">{name}</dt>
    <dd className="min-w-0 wrap-anywhere max-sm:mb-2">{children}</dd>
  </>
)

const SETTING: Record<SettingName, TextKey> = {
  title: 'bases.form.title', about: 'bases.form.about', labels: 'bases.form.labels', examples: 'bases.form.examples', owner: 'bases.form.owner', editors: 'bases.form.editors', searchers: 'bases.form.searchers', agents: 'bases.form.agents', writers: 'bases.form.writers', needsApproval: 'bases.form.needsApproval', forTests: 'bases.form.forTests', keepDays: 'bases.form.keepDays',
}

/** Only what the person changes is sent. When somebody else was faster, the page says in what, and nothing of theirs is replaced in silence. */
function Change({ area, base, known }: OfBase) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, address } = useConsole()
  const [first, setFirst] = useState<OneBase>(base)
  // the page of an agent leads here with the people who write to it and may not search here yet
  const [asked] = useState(() => rolesIn(address.query().get('let')).filter((role) => ![base.owner, ...base.editors, ...base.searchers].includes(role)))
  const [written, setWritten] = useState<Written>(() => ({ ...writtenOf(base), searchers: [...base.searchers, ...asked] }))
  const [wrong, setWrong] = useState<Wrong>({})
  const [isEmpty, setEmpty] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** Of the base that this person has seen last: with the form, or in what the form says about the changes of others. */
  const seen = useRef(base.seen)
  const others = first.seen === base.seen ? [] : differentIn(first, base)
  // once the form says what the others have changed, the next press goes over it
  useEffect(() => {
    seen.current = base.seen
  }, [base.seen])
  return (
    <ReasonDialog
      label={t('bases.change')}
      title={t('bases.change.title', { title: visible(first.title) })}
      confirm={t('bases.change.go')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      isAsked={asked.length > 0}
      onOpen={() => {
        setFirst(base)
        setWritten(writtenOf(base))
        setWrong({})
        setEmpty(false)
        seen.current = base.seen
      }}
      isReady={() => {
        const found = wrongIn(written)
        setWrong(found)
        const field = (['title', 'labels', 'examples', 'owner', 'keepDays'] as const).find((one) => found[one] !== undefined)
        if (field) focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, textarea)`))
        const isNothing = !field && changedIn(first, written) === null
        setEmpty(isNothing)
        return !field && !isNothing
      }}
      send={() => client('knowledge_bases.set', { params: { area: area.id, base: base.id }, body: { ...changedIn(first, written)!, seen: seen.current } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => {
        const changed = changedIn(first, written)
        const now = settingsOf(writtenOf(base))
        return changed !== null && differentIn({ ...now, ...changed }, now).length === 0
      }}
      said={() => t('bases.change.said')}
      onDone={() => void known.refresh()}
    >
      <div ref={form} className="space-y-4">
        {asked.length > 0 && <Notice>{t('bases.change.asked', { roles: new Intl.ListFormat(language).format(asked) })}</Notice>}
        <Fields area={area.id} mayGive={base.may.give} isOutside={standsOutside(base)} written={written} wrong={wrong} onChange={(more) => setWritten({ ...written, ...more })} />
        <div role="alert" className="empty:hidden">
          {others.length > 0 && (
            <Notice title={t('bases.change.faster')}>
              <p>{t('bases.change.faster.what', { settings: new Intl.ListFormat(language, { type: 'conjunction' }).format(others.map((one) => t(SETTING[one]))) })}</p>
              <p>{t('bases.change.faster.next')}</p>
            </Notice>
          )}
        </div>
        {isEmpty && (
          <p role="alert" className="text-label font-medium text-destructive">
            {t('bases.change.nothing')}
          </p>
        )}
      </div>
    </ReasonDialog>
  )
}

function Fields({ area, mayGive, isOutside, ...fields }: { area: string; mayGive: boolean; isOutside: boolean; written: Written; wrong: Wrong; onChange(more: Partial<Written>): void }) {
  const { t } = useTexts()
  const all = { ...fields, choices: useChoices(area) }
  return (
    <>
      <NameFields {...all} />
      <AsOneFields area={area} {...all} />
      <OwnerField {...all} isOff={!mayGive} {...(!mayGive && { hint: t('bases.form.owner.fixed') })} />
      <AccessFields {...all} />
      {!isOutside && <WritersField {...all} />}
      <ApprovalField {...all} />
      <RuleFields {...all} />
    </>
  )
}

function Delete({ area, base, known, kept }: OfBase) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const leadOn = useWayOn()
  const { users, documents } = base
  return (
    <ReasonDialog
      label={t('bases.delete')}
      confirmLook="danger"
      title={t('bases.delete.title', { title: visible(base.title) })}
      confirm={t('bases.delete.go')}
      reasonLabel={null}
      send={() => client('knowledge_bases.delete', { params: { area: area.id, base: base.id } })}
      failed={(failure) => <Refused failure={failure}>{failure.error?.reason === 'in_use' && users.length > 0 && <Users users={users} />}</Refused>}
      refresh={() => void known.refresh()}
      onOpen={() => kept.keep(true)}
      onClose={() => kept.keep(false)}
      at={kept.at}
      hasArrived={() => kept.isGone}
      said={() => t('bases.delete.said', { title: visible(base.title) })}
      onDone={() => leadOn(basesPath(area.id))}
    >
      <p className="text-label">{t('bases.delete.more', { count: documents })}</p>
      {base.index !== null && (
        <Notice title={t('bases.refused.hasIndex')}>
          <SeeIndex area={area} base={base} />
        </Notice>
      )}
      {users.length > 0 && (
        <Notice title={t('bases.refused.inUse')}>
          <Users users={users} />
        </Notice>
      )}
    </ReasonDialog>
  )
}

function Users({ users }: Pick<OneBase, 'users'>) {
  const { t } = useTexts()
  return (
    <ul className="list-disc ps-5">
      {users.map(({ package: of, kind, id, title, brings = false, label }) => (
        <li key={`${of} ${kind} ${id} ${brings} ${label ?? ''}`} className="wrap-anywhere">
          {visible(title)} ({id}): {label !== undefined ? t('bases.refused.inUse.byLabel', { label }) : t(brings ? 'bases.refused.inUse.brings' : 'bases.refused.inUse.searches')}
        </li>
      ))}
    </ul>
  )
}
