/** Which servers are asked before a text goes on (SAF-1): the services of a cloud (SAF-6), and those of the company (SAF-7). */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { AWAY_RULES, type AwayRule, FOUND_RULES, type FoundRule } from '@nexgile/agent-spec/content'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { Switch } from '../judges/parts'
import { Card, type CardProps, ChangeDialog, Choice, Places, SMALL_BUTTON } from './parts'
import { checkAtFirst, checkOf, CLOUDS, findsPeopleOnly, isCloud, isOwnKind, type OneCheck, OWN_KINDS, ownChecks, type Rules, withCheck } from './rules'
import { checkName, checkWords } from './words'

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/

function Line({ id, rules, edit, beside, onOpen }: CardProps & { id: string; beside?: ReactNode; onOpen(): void }) {
  const { t } = useTranslation()
  const about = useId()
  const check = checkOf(rules, id)
  const name = checkName(t, id)
  return (
    <li className="flex min-w-0 flex-col gap-1 py-1.5" data-rules-check={id} data-on={check !== null}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <Switch name={id} isOn={check !== null} label={name} isLocked={!edit} describedBy={about} onChange={(on) => edit?.choose(withCheck(id, on ? checkAtFirst(id) : null))} />
        <span dir="auto" className="min-w-0 flex-1 text-label-sm font-medium wrap-anywhere">{name}</span>
        {beside}
        {edit && check && <SecondaryButton onClick={onOpen} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name })} data-rules-change={id}>{t('studio.contentRules.change')}</SecondaryButton>}
      </div>
      <p id={about} className="ps-12 text-label-sm text-secondary wrap-anywhere">{check ? checkWords(t, id, check, !beside) : t('studio.contentRules.checks.off')}</p>
    </li>
  )
}

export function CloudChecks({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Card title={t('studio.contentRules.checks.clouds')} name="cloud-checks">
      <ul role="list" className="flex min-w-0 flex-col">
        {CLOUDS.map((id) => <Line key={id} id={id} rules={rules} edit={edit} onOpen={() => setOpen(id)} />)}
      </ul>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.checks.cloudsAbout')}</p>
      {edit && open && <CheckDialog id={open} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

export function OwnChecks({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<string | null>(null)
  const ids = ownChecks(rules)
  return (
    <Card title={t('studio.contentRules.checks.own')} name="own-checks">
      {ids.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col">
          {ids.map((id) => {
            const check = checkOf(rules, id)!
            return (
              <Line
                key={id} id={id} rules={rules} edit={edit} onOpen={() => setOpen(id)}
                beside={edit && <Choice<AwayRule> name={`${id} away`} hidesLabel label={t('studio.contentRules.checks.awayOf', { name: checkName(t, id) })} value={check.away} options={AWAY_RULES.toReversed().map((away) => [away, t(`studio.contentRules.checks.away.${away}`)] as const)} onChange={(away) => edit.choose(withCheck(id, { ...check, away }, check))} className="w-40" />}
              />
            )
          })}
        </ul>
      )}
      <p className="text-label-sm text-secondary">{t(ids.length > 0 ? 'studio.contentRules.checks.ownAbout' : 'studio.contentRules.checks.ownNone')}</p>
      {edit && <SecondaryButton onClick={() => setOpen('')} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5 self-start`} data-rules-add="check"><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.contentRules.checks.add')}</SecondaryButton>}
      {edit && open !== null && <CheckDialog id={open} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

/** `id`: empty for a new one of the company. */
function CheckDialog({ id, rules, edit, onClose }: { id: string; rules: Rules; edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const isNew = id === ''
  const [was] = useState<OneCheck>(() => checkOf(rules, id) ?? checkAtFirst(id))
  const [check, setCheck] = useState(was)
  const free = OWN_KINDS.filter((kind) => !(kind in (rules.checks ?? {})))
  const [kind, setKind] = useState<string>('one')
  const [typed, setTyped] = useState('')
  const [isTouched, setTouched] = useState(false)
  const field = useId()
  const name = !isNew ? id : kind === 'one' ? typed.trim() : kind
  const nameProblem = !isNew || kind !== 'one' ? null
    : name === '' ? t('studio.contentRules.checks.idMissing') : !ID.test(name) ? t('studio.contentRules.checks.idWrong') : name in (rules.checks ?? {}) || isCloud(name) || isOwnKind(name) ? t('studio.contentRules.checks.idTwice') : null
  const hasPlaces = name !== 'opa'
  const placesProblem = hasPlaces && check.places.length === 0 ? t('studio.contentRules.checks.nowhere') : null
  return (
    <ChangeDialog
      name="check" title={isNew ? t('studio.contentRules.checks.add') : checkName(t, id)} about={<p>{t(isCloud(id) ? 'studio.contentRules.checks.cloudsAbout' : 'studio.contentRules.checks.ownAbout')}</p>} save={edit.save} onClose={onClose}
      change={() => {
        setTouched(true)
        return nameProblem ?? placesProblem ? null : withCheck(name, check, isNew ? null : was)
      }}
    >
      {isNew && (
        <>
          <Choice name="check-kind" label={t('studio.contentRules.checks.which')} value={kind} options={[['one', t('studio.contentRules.checks.one')] as const, ...free.map((one) => [one, checkName(t, one)] as const)]} onChange={setKind} />
          {kind === 'one' && (
            <TextField
              id={field} label={t('studio.contentRules.checks.id')} hint={t('studio.contentRules.checks.idHint')} value={typed} maxLength={63} autoComplete="off" spellCheck={false} dir="ltr" error={isTouched ? nameProblem : null} className="w-full"
              onChange={(event) => setTyped(event.target.value)} data-rules-check-id=""
            />
          )}
        </>
      )}
      {hasPlaces
        ? <Places label={t('studio.contentRules.checks.where')} hint={t('studio.contentRules.checks.whereModel')} places={check.places} problem={isTouched ? placesProblem : null} onChange={(places) => setCheck({ ...check, places })} />
        : <p className="text-label-sm text-secondary">{t('studio.contentRules.checks.whereOpa')}</p>}
      {isCloud(id) && !findsPeopleOnly(id) && <Choice<FoundRule> name="check-found" label={t('studio.contentRules.checks.foundLabel')} value={check.found} options={FOUND_RULES.toReversed().map((one) => [one, t(`studio.contentRules.checks.found.${one}`)] as const)} onChange={(found) => setCheck({ ...check, found })} />}
      <Choice<AwayRule> name="check-away" label={t('studio.contentRules.checks.awayLabel')} value={check.away} options={AWAY_RULES.toReversed().map((one) => [one, t(`studio.contentRules.checks.away.${one}`)] as const)} onChange={(away) => setCheck({ ...check, away })} />
    </ChangeDialog>
  )
}
