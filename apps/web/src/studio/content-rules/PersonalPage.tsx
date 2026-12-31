/**
 * "Personal data that is found", `/o/:orgSlug/studio/content-rules?view=personal` (GRD-7, docs/agents/personal-data.md): each kind with an example and a switch
 * of its own, a text to try, and what the service of a cloud finds beside our own check. What a person chooses goes into the draft, like every other
 * content rule.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContentShape } from '@nexgile/agent-spec/content'
import type { StudioContentRulesPage } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { Switch } from '../judges/parts'
import type { StudioClient } from '../home-store'
import { BesideOurs } from './BesideOurs'
import { Card, type CardProps, Choice, SMALL_BUTTON } from './parts'
import { hiddenAsOf, HIDDEN_CHOICES, isHidden, isOn, isPartlyHidden, SMALL_KINDS, WHOLE_KINDS, withHiddenAs, withKind } from './personal'
import { KindsDialog } from './PersonalData'
import { kindChoiceOf, rulesOfKind } from './rules'
import { TryPersonal } from './TryPersonal'
import { kindWord } from './words'

export interface PersonalPageProps extends CardProps {
  client: StudioClient
  orgId: string
  slug: string
  page: StudioContentRulesPage
  isSaving: boolean
}

export function PersonalPage({ rules, edit, client, orgId, slug, page, isSaving }: PersonalPageProps) {
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)] xl:grid-cols-[minmax(0,1.25fr)_minmax(20rem,1fr)]" data-personal-page="">
      <div className="flex min-w-0 flex-col gap-4">
        <Kinds of="small" kinds={SMALL_KINDS} rules={rules} edit={edit} />
        <Kinds of="whole" kinds={WHOLE_KINDS} rules={rules} edit={edit} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <TryPersonal client={client} orgId={orgId} page={page} isSaving={isSaving} />
        <BesideOurs client={client} slug={slug} page={page} />
      </div>
    </div>
  )
}

/** On a phone each line stands below the other, and the roles say that it is a table all the same. */
const LINE = 'border-t border-border align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:py-2.5'

export function Kinds({ of, kinds, rules, edit }: CardProps & { of: 'small' | 'whole'; kinds: readonly ContentShape[] }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const title = t(`studio.contentRules.personal.${of}.title`)
  return (
    <Card
      title={title} name={`kinds-${of}`}
      aside={edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.personal.changeOf', { title })} data-rules-change={`kinds-${of}`}>{t('studio.contentRules.personal.byPlace')}</SecondaryButton>}
    >
      <p className="text-label-sm text-secondary">{t(`studio.contentRules.personal.${of}.about`)}</p>
      <table role="table" aria-label={title} className="w-full border-collapse text-start text-label-sm max-md:block">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row" className="text-secondary">
            {(['kind', 'example', 'then', 'on'] as const).map((column) => <th key={column} role="columnheader" scope="col" className="px-2 py-1.5 text-start font-normal first:ps-0 last:pe-0">{t(`studio.contentRules.personal.column.${column}`)}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-md:block">
          {kinds.map((kind) => <KindLine key={kind} kind={kind} rules={rules} edit={edit} />)}
        </tbody>
      </table>
      {edit && isOpen && <KindsDialog kinds={kinds} name={`kinds-${of}`} title={title} rules={rules} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function KindLine({ kind, rules, edit }: CardProps & { kind: ContentShape }) {
  const { t } = useTranslation()
  const about = useId()
  const name = kindWord(t, kind)
  const on = isOn(rules, kind)
  const choice = kindChoiceOf(rulesOfKind(rules, kind))
  const then = t(`studio.contentRules.kinds.choice.${choice ?? 'places'}`)
  const partly = isPartlyHidden(kind) && isHidden(rules, kind) ? kind : null
  return (
    <tr role="row" className={LINE} data-personal-kind={kind} data-on={on}>
      <th role="rowheader" scope="row" className="min-w-0 py-2.5 pe-2 text-start font-medium wrap-anywhere max-md:p-0">{name}</th>
      <td role="cell" id={about} dir="auto" className="min-w-0 px-2 py-2.5 text-secondary wrap-anywhere max-md:order-3 max-md:col-span-2 max-md:p-0">{t(`studio.contentRules.personal.example.${kind}`)}</td>
      <td role="cell" className={`min-w-0 px-2 py-2 md:w-60 max-md:order-4 max-md:col-span-2 max-md:p-0 ${on ? '' : 'text-secondary'}`}>
        <span className="inline-block py-0.5" data-personal-then={choice ?? 'places'}>{then}</span>
        {partly && (edit ? (
          <Choice
            name={`hidden-${partly}`} hidesLabel isLong label={t(`studio.contentRules.hiddenAs.${partly}`)} value={hiddenAsOf(rules, partly)}
            options={HIDDEN_CHOICES[partly].map((as) => [as, t(`studio.contentRules.personal.hidden.${partly}.${as}`)] as const)} onChange={(as) => edit.choose(withHiddenAs(partly, as))}
          />
        ) : <span className="block text-secondary" data-personal-hidden={partly}>{t(`studio.contentRules.personal.hidden.${partly}.${hiddenAsOf(rules, partly)}`)}</span>)}
      </td>
      <td role="cell" className="py-2.5 ps-2 text-end max-md:order-2 max-md:p-0"><Switch name={kind} isOn={on} label={name} describedBy={about} isLocked={!edit} onChange={(next) => edit?.choose(withKind(kind, next))} /></td>
    </tr>
  )
}
