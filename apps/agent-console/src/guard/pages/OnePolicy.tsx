/** `areas/<area>/programs/guard/policies/<name>`: what a policy asks for, in words, and all of its versions. `/change`: its fields. `areas/<area>/programs/guard/new`: a new one. */
import { useId, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { personName, type Setting } from '../../settings/words.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { countIn, guardPath, limitsOf, linesOf, mapWords, type RuleLook, searchFor, settingOf, toolLinesOf } from '../words.ts'
import { Back, mayMakePolicies } from './Guard.tsx'
import { PolicyForm, type PolicySettings } from './PolicyForm.tsx'

type Who = { id: string }
interface Props {
  area: AreaOfMe
  me: Who
}
const ofGuards = <T extends { name: string }>(all: readonly T[]): T[] => all.filter(({ name }) => name.startsWith(settingOf('')))

export function NewPolicy({ area, me }: Props) {
  const { texts: { t } } = useConsole()
  const leadOn = useWayOn()
  const { known, settings, shared } = useSettings(area, me, () => {})
  return (
    <Page title={t('guard.new')} known={known} above={<ToAll area={area} />}>
      <p className="-mt-2 mb-6 max-w-3xl text-secondary sm:-mt-5">{t('guard.new.what')}</p>
      {known.data && (
        <div className="max-w-4xl">
          <PolicyForm
            {...shared} of={area} setting={null} settings={ofGuards(settings)} proposals={ofGuards(shared.proposals)}
            onKept={(name, waits) => leadOn(waits ? `${guardPath(area.id)}?said=waits` : `${guardPath(area.id, 'policies', name)}?said=made`)}
          />
        </div>
      )}
    </Page>
  )
}

const ToAll = ({ area }: { area: AreaOfMe }) => <Back to={guardPath(area.id)}>{useTexts().t('guard.title')}</Back>

export function OnePolicy({ area, me, name, isChange }: Props & { name: string; isChange: boolean }) {
  return mayMakePolicies(area) ? <Changeable area={area} me={me} name={name} isChange={isChange} /> : <Shown area={area} name={name} settings={null} />
}

function Changeable({ area, me, name, isChange }: Props & { name: string; isChange: boolean }) {
  const { texts: { t } } = useConsole()
  const leadOn = useWayOn()
  const { known, settings, shared } = useSettings(area, me, () => {})
  const setting = settings.find((one) => one.name === settingOf(name))
  const all = { ...shared, settings: ofGuards(settings), proposals: ofGuards(shared.proposals) }
  if (!isChange || (known.data && (!setting || setting.value === null))) return <Shown area={area} name={name} settings={known.data ? all : null} />
  return (
    <Page title={t('guard.change')} open={visible(name)} known={known} above={<Back to={guardPath(area.id, 'policies', name)}>{visible(name)}</Back>}>
      <p className="-mt-2 mb-6 max-w-3xl text-secondary sm:-mt-5">{t('guard.change.what', { name: visible(name) })}</p>
      {setting && (
        <div className="max-w-4xl space-y-4">
          <Waits area={area} setting={setting} settings={all} />
          <PolicyForm {...all} of={area} setting={setting} onKept={(_, waits) => leadOn(`${guardPath(area.id, 'policies', name)}?said=${waits ? 'waits' : 'changed'}`)} />
        </div>
      )}
    </Page>
  )
}

function Waits({ area, setting, settings }: { area: AreaOfMe; setting: Setting; settings: PolicySettings }) {
  const { t } = useTexts()
  if (!settings.proposals.some(({ name }) => name === setting.name)) return null
  return (
    <p id={waitsId(setting.name)} className="text-label">
      <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
        {t('guard.policy.waits')}
      </Link>
    </p>
  )
}

const LOOKS: Record<RuleLook, string> = { refuse: 'bg-destructive-tint text-destructive', hide: 'bg-destructive-tint text-destructive', ask: 'bg-info-tint text-info', note: 'bg-fill-selected' }
const SAYS = { made: 'guard.said.made', changed: 'guard.said.changed', waits: 'changes.said.waits' } as const

function Shown({ area, name, settings }: { area: AreaOfMe; name: string; settings: PolicySettings | null }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const known = useAnswer('guard.policy', { params: { area: area.id, policy: name } })
  const { data } = known
  // the time zone of the area stands there
  const { data: use } = useAnswer('guard.use', { params: { area: area.id }, query: {} })
  const asked = address.query()
  const wanted = Number(asked.get('version'))
  const shown = data?.versions.find(({ version }) => version === wanted) ?? data?.versions[0]
  const isNewest = shown !== undefined && shown === data?.versions[0]
  const setting = settings?.settings.find((one) => one.name === settingOf(name))
  const said = SAYS[asked.get('said') as keyof typeof SAYS]
  const title = shown && typeof (shown.policy as { title?: unknown } | null)?.title === 'string' ? visible((shown.policy as { title: string }).title) : visible(name)
  const id = useId()
  // the answer to it can get lost: then the page knows that the policy is gone before its question does, which has to say it
  const [isTaking, setTaking] = useState(false)
  const isGoing = isTaking && known.error?.code === 'not_found'
  return (
    <Page
      title={t('guard.policy', { title })} known={isGoing ? { ...known, error: null } : known} above={<ToAll area={area} />}
      actions={
        settings && setting && (setting.value !== null || isTaking) && (
          <div className="flex flex-wrap gap-2">
            {setting.value !== null && <LinkButton to={guardPath(area.id, 'policies', name, 'change')}>{t('changes.change')}</LinkButton>}
            <TakeAway area={area} name={name} setting={setting} settings={settings} onTaking={setTaking} />
          </div>
        )
      }
    >
      <Said isAnswer className="mb-4 max-w-4xl empty:hidden">{said && <Notice kind="good">{t(said)}</Notice>}</Said>
      {data && shown && (
        <div className="max-w-4xl space-y-6">
          {settings && setting && <Waits area={area} setting={setting} settings={settings} />}
          <p className="text-label">{t('guard.policy.named', { name: data.name, version: `${data.name}@${shown.version}` })}</p>
          {!isNewest && (
            <Notice title={t('guard.policy.old', { version: String(shown.version) })}>
              <Link to={guardPath(area.id, 'policies', name)} className="underline underline-offset-2">
                {t('guard.policy.toNewest', { version: String(data.versions[0]!.version) })}
              </Link>
            </Notice>
          )}
          <Rules policy={shown.policy} />
          <section aria-labelledby={id} className="min-w-0 space-y-3">
            <h2 id={id} className="text-label-lg font-semibold">
              {t('guard.versions')}
            </h2>
            <p className="text-label text-secondary">{t('guard.versions.what')}</p>
            <Table label={t('guard.versions')} look="few" columns={(['version', 'when', 'who', 'why'] as const).map((one) => ({ id: one, name: t(`guard.column.${one}`) }))}>
              {data.versions.map(({ version, at, by, reason }) => (
                <Row key={version}>
                  <RowName>
                    <Link to={guardPath(area.id, 'policies', name) + (version === data.versions[0]!.version ? '' : `?version=${version}`)} aria-current={version === shown.version ? 'true' : undefined} className="text-link underline underline-offset-2 hover:no-underline aria-[current]:font-semibold">
                      {t('guard.version', { version: countIn(language, version) })}
                    </Link>
                  </RowName>
                  <Cell of="when">{momentIn(language, Date.parse(at), use?.timeZone)}</Cell>
                  <Cell of="who">{personName(texts, by)}</Cell>
                  <Cell of="why">{visible(reason)}</Cell>
                </Row>
              ))}
            </Table>
            <AreaClock timeZone={use?.timeZone} />
          </section>
          <p className="text-label">
            <Link to={guardPath(area.id, 'calls') + searchFor({ policy: data.name })} className="text-link underline underline-offset-2 hover:no-underline">
              {t('guard.policy.calls')}
            </Link>
          </p>
        </div>
      )}
    </Page>
  )
}

function Rules({ policy }: { policy: unknown }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  if (policy === null) return <Notice kind="bad">{t('guard.policy.unread')}</Notice>
  const [lines, tools, limits] = [linesOf(texts, policy), toolLinesOf(texts, policy), limitsOf(policy)]
  const inList = (words: readonly string[]): string => new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)
  return (
    <>
      <section aria-labelledby={`${id}-texts`} className="min-w-0 space-y-3">
        <h2 id={`${id}-texts`} className="text-label-lg font-semibold">
          {t('guard.form.texts')}
        </h2>
        <p className="text-label text-secondary">{t('guard.policy.beside')}</p>
        {lines.length > 0 && (
          <dl className="@container divide-y divide-subtle rounded-lg border bg-paper">
            {lines.map(({ what, about, places, then, look }, index) => (
              <div key={index} className="grid gap-x-4 gap-y-1 px-4 py-2.5 @2xl:grid-cols-[minmax(0,1fr)_13rem_13rem]">
                <dt className="min-w-0 break-words">
                  {what}
                  {about && <span className="block text-label text-secondary">{about}</span>}
                </dt>
                <dd className="text-label text-secondary">{places === null ? t('guard.at.said') : places.length === 4 ? t('content.allTexts') : inList(places.map((place) => t(`guard.at.${place}`)))}</dd>
                <dd>
                  <span className={`inline-block rounded-md px-2 py-0.5 text-label font-medium ${LOOKS[look]}`}>{t(then)}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      {tools.length > 0 && (
        <section aria-labelledby={`${id}-tools`} className="min-w-0 space-y-3">
          <h2 id={`${id}-tools`} className="text-label-lg font-semibold">
            {t('guard.form.tools')}
          </h2>
          <dl className="@container divide-y divide-subtle rounded-lg border bg-paper">
            {tools.map(({ what, then, look, reason }, index) => (
              <div key={index} className="grid gap-x-4 gap-y-1 px-4 py-2.5 @2xl:grid-cols-[minmax(0,1fr)_13rem]">
                <dt className="min-w-0 wrap-anywhere">
                  {what}
                  {reason && <span className="block text-label text-secondary">{t('runs.quoted', { text: reason })}</span>}
                </dt>
                <dd>
                  <span className={`inline-block rounded-md px-2 py-0.5 text-label font-medium ${LOOKS[look]}`}>{t(then)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section aria-labelledby={`${id}-more`} className="min-w-0 space-y-3">
        <h2 id={`${id}-more`} className="text-label-lg font-semibold">
          {t('guard.policy.more')}
        </h2>
        <ul className="list-disc space-y-1 ps-5 text-label">
          <li>{mapWords(texts, policy)}</li>
          <li>{limits.perMinute === null ? t('guard.policy.perMinute.none') : t('guard.policy.perMinute', { count: limits.perMinute })}</li>
          {limits.asksModel && <li>{t('guard.policy.usdPerDay', { amount: new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' }).format(Number(limits.usdPerDay ?? '10')) })}</li>}
          <li>{limits.says === null ? t('guard.policy.says.none') : t('guard.policy.says', { text: limits.says })}</li>
        </ul>
      </section>
    </>
  )
}

function TakeAway({ area, name, setting, settings, onTaking }: { area: AreaOfMe; name: string; setting: Setting; settings: PolicySettings; onTaking(is: boolean): void }) {
  const { client, texts: { t } } = useConsole()
  const leadOn = useWayOn()
  const sending = useSending({ ...settings, setting })
  const [isGone, setGone] = useState(false)
  return (
    <ReasonDialog
      label={t('guard.takeAway')} title={t('guard.takeAway.title', { name: visible(name) })} confirm={t('guard.takeAway.now')} offBecause={sending.offBecause} confirmLook="danger" leave={t('changes.back.leave')} reasonLabel={t('changes.reason')}
      onOpen={() => {
        onTaking(true)
        sending.open()
      }}
      onClose={() => onTaking(false)}
      send={(reason) => sending.send((replaces) => client('settings.back', { params: { area: area.id, name: setting.name }, body: { to: 0, replaces, reason } }))}
      failed={sending.failed} refresh={settings.refresh} at={settings.at} hasArrived={sending.hasArrived}
      // the page that comes says it
      said={() => ''}
      goesAway
      onDone={() => {
        if (isGone) return
        setGone(true)
        settings.refresh()
        leadOn(`${guardPath(area.id)}?said=${sending.waits() ? 'waits' : 'gone'}`)
      }}
    >
      <p className="text-label">{t('guard.takeAway.more')}</p>
      <p className="text-label">{t('changes.rule.second.looser')}</p>
    </ReasonDialog>
  )
}
