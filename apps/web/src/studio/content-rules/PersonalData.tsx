/** The kinds of personal data and what happens with each of them (SAF-1). Kinds with the same rules are one line. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTENT_PLACES, CONTENT_RULES, type ContentPlace, type ContentRule, type ContentShape } from '@nexgile/agent-spec/content'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { studioContentRulesPath } from '../paths'
import { Card, type CardProps, ChangeDialog, Choice, SMALL_BUTTON } from './parts'
import { isSameKindRule, KIND_CHOICES, KINDS, type KindChoice, kindChoiceOf, kindLines, type KindRules, rulesOfKind, withKinds } from './rules'
import { happensWord, kindsInWords, kindWord, placesWord, ruleWord } from './words'

const PILL = 'inline-block rounded-full px-2 py-0.5 text-label-sm font-medium wrap-anywhere'
/** What is hidden only in some texts has the look of a question: it goes on somewhere. */
const LOOKS: Readonly<Record<ContentRule, string>> = {
  hide: 'bg-destructive-tint text-destructive', refuse: 'bg-destructive-tint text-destructive', ask: 'bg-info-tint text-info', note: 'bg-fill-selected', let_through: 'bg-fill-selected text-secondary',
}

/** `slug`: null where the page with an example of each kind is of no use, such as for an older version. */
export function PersonalData({ rules, edit, slug }: CardProps & { slug: string | null }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const lines = kindLines(rules)
  return (
    <Card
      title={t('studio.contentRules.kinds.title')} name="personal"
      aside={(
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="text-label-sm text-secondary">{t('studio.contentRules.kinds.count', { count: KINDS.length, number: formatNumber(KINDS.length) })}</span>
          {slug !== null && <ShellLink href={studioContentRulesPath(slug, { view: 'personal' })} className={`${LINK} inline-flex min-h-6 items-center text-label-sm`} {...{ 'data-rules-to-kinds': '' }}>{t('studio.contentRules.kinds.all')}</ShellLink>}
          {edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.kinds.change')} data-rules-change="personal">{t('studio.contentRules.change')}</SecondaryButton>}
        </div>
      )}
    >
      {/* a phone is too narrow for three columns: the lines stand below each other there, and the roles say that it is a table all the same */}
      <table role="table" aria-label={t('studio.contentRules.kinds.title')} className="w-full border-collapse text-start text-label-sm max-sm:block">
        <thead role="rowgroup" className="max-sm:sr-only">
          <tr role="row" className="text-secondary">
            {(['kind', 'where', 'what'] as const).map((column) => <th key={column} role="columnheader" scope="col" className="px-2 py-1.5 text-start font-normal first:ps-0">{t(`studio.contentRules.kinds.column.${column}`)}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-sm:block">
          {lines.map(({ kinds, rules: of }) => (of.length === 0 ? [{ rule: 'let_through' as const, at: [...CONTENT_PLACES] }] : of).map(({ rule, at }, index) => (
            <tr key={`${kinds[0]} ${rule}`} role="row" className={`align-top max-sm:block max-sm:py-2 ${index === 0 ? 'border-t border-border' : 'max-sm:pt-0'}`} data-rules-kinds={kinds.join(' ')} data-rule={`${rule} ${at.join(' ')}`}>
              {index === 0 && <th role="rowheader" scope="rowgroup" rowSpan={Math.max(1, of.length)} className="min-w-0 py-2 pe-2 text-start font-normal wrap-anywhere max-sm:block max-sm:p-0">{kindsInWords(t, kinds)}</th>}
              <td role="cell" className="px-2 py-2 text-secondary sm:w-44 max-sm:inline max-sm:p-0 max-sm:pe-2">{placesWord(t, at)}</td>
              <td role="cell" className="px-2 py-2 sm:w-48 max-sm:inline-block max-sm:p-0"><span className={`${PILL} ${rule === 'hide' && at.length < CONTENT_PLACES.length ? LOOKS.ask : LOOKS[rule]}`}>{happensWord(t, rule, at)}</span></td>
            </tr>
          )))}
        </tbody>
      </table>
      {edit && isOpen && <KindsDialog kinds={KINDS} name="personal" title={t('studio.contentRules.kinds.change')} rules={rules} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

const CHOICES = Object.keys(KIND_CHOICES) as KindChoice[]

/** All kinds with one choice each, and with a rule for each place behind it. */
export function KindsDialog({ kinds, name, title, rules, edit, onClose }: CardProps & { kinds: readonly ContentShape[]; name: string; title: string; edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  /** What the person changed, and nothing else: somebody can change another kind meanwhile. */
  const [changed, setChanged] = useState<ReadonlyMap<ContentShape, KindRules>>(new Map())
  const set = (kind: ContentShape, next: KindRules) => setChanged(new Map(changed).set(kind, next))
  return (
    <ChangeDialog name={name} title={title} about={<p>{t('studio.contentRules.kinds.about')}</p>} wide="xl" save={edit.save} change={() => withKinds(changed)} onClose={onClose}>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {kinds.map((kind) => <KindRow key={kind} kind={kind} was={rulesOfKind(rules, kind)} of={changed.get(kind) ?? rulesOfKind(rules, kind)} onChange={(next) => set(kind, next)} />)}
      </ul>
    </ChangeDialog>
  )
}

function KindRow({ kind, was, of, onChange }: { kind: ContentShape; was: KindRules; of: KindRules; onChange(next: KindRules): void }) {
  const { t } = useTranslation()
  const choice = kindChoiceOf(of)
  const [isByPlace, setByPlace] = useState(choice === null)
  const name = kindWord(t, kind)
  return (
    <li className="flex min-w-0 flex-col gap-2 py-2.5" data-rules-kind={kind} data-changed={isSameKindRule(was, of) ? undefined : ''}>
      <div className="grid min-w-0 items-center gap-x-3 gap-y-1.5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
        <span className="min-w-0 text-label-sm font-medium wrap-anywhere">{name}</span>
        <Choice<KindChoice>
          label={t('studio.contentRules.kinds.what', { kind: name })} hidesLabel name={kind} value={choice ?? ''}
          options={[...(choice === null ? [['', t('studio.contentRules.kinds.choice.places')] as const] : []), ...CHOICES.map((one) => [one, t(`studio.contentRules.kinds.choice.${one}`)] as const)]} onChange={(next) => onChange(KIND_CHOICES[next])}
        />
        <button type="button" aria-expanded={isByPlace} aria-label={t('studio.contentRules.kinds.byPlaceOf', { kind: name })} onClick={() => setByPlace(!isByPlace)} className="min-h-9 justify-self-start rounded-md px-1 text-label-sm font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent max-md:min-h-11" data-rules-by-place="">{t('studio.contentRules.kinds.byPlace')}</button>
      </div>
      {isByPlace && (
        <div className="grid min-w-0 gap-3 rounded-lg bg-sunken p-3 sm:grid-cols-2 lg:grid-cols-4">
          {CONTENT_PLACES.map((place: ContentPlace) => (
            <Choice<ContentRule>
              key={place} label={t(`studio.contentRules.at.${place}`)} name={`${kind} ${place}`} value={of[place]} options={CONTENT_RULES.map((rule) => [rule, ruleWord(t, rule)] as const)}
              onChange={(rule) => onChange({ ...of, [place]: rule })}
            />
          ))}
        </div>
      )}
    </li>
  )
}
