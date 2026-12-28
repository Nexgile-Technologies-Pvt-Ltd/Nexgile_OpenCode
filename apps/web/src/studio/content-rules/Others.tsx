/** The rest of what a version can say (SAF-1): which models may be asked, and what happens with keys, with hidden orders, and when a check does not answer. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTENT_PLACES, CONTENT_SHAPES, MARK_RULES, type MarkRule, ORDER_MARKS, OUTSIDE_FAILS, type OutsideFails, SHAPES_FOR_PEOPLE } from '@nexgile/agent-spec/content'
import { written } from '@nexgile/agent-spec/signs'
import { formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, LABEL } from '../release/parts'
import { Card, type CardProps, ChangeDialog, Choice, SMALL_BUTTON } from './parts'
import { KindsDialog } from './PersonalData'
import { differenceOf, linesOf, type Rules, rulesOfKind, withContent, withModels } from './rules'
import { happensWord, kindsInWords, kindWord, markWord, placesWord } from './words'

type Edit = NonNullable<CardProps['edit']>

// ── models ───────────────────────────────────────────────────────────────────

const [NAMES_MOST, LABELS_MOST] = [200, 20]
const LABEL_WORD = /^[a-z0-9][a-z0-9-]{0,62}$/

export function Models({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { names = [], labels = [] } = rules.models ?? {}
  return (
    <Card title={t('studio.contentRules.models.title')} name="models" aside={edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.models.change')} data-rules-change="models">{t('studio.contentRules.change')}</SecondaryButton>}>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.models.about')}</p>
      {names.length === 0 ? <p className="text-label-sm" data-rules-none="models">{t('studio.contentRules.models.all')}</p> : (
        <ul role="list" className="flex min-w-0 flex-wrap gap-1.5" data-rules-models={names.length}>
          {names.map((name) => <li key={name} className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 font-mono text-label-sm wrap-anywhere">{written(name)}</li>)}
        </ul>
      )}
      {labels.length > 0 && <p className="text-label-sm wrap-anywhere" data-rules-labels="">{t('studio.contentRules.models.labels', { labels: formatList(labels) })}</p>}
      {edit && isOpen && <ModelsDialog rules={rules} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function ModelsDialog({ rules, edit, onClose }: { rules: Rules; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [was] = useState({ names: rules.models?.names ?? [], labels: rules.models?.labels ?? [] })
  const [names, setNames] = useState(was.names.join('\n'))
  const [labels, setLabels] = useState(was.labels.join('\n'))
  const [isTouched, setTouched] = useState(false)
  const [allNames, allLabels] = [linesOf(names), linesOf(labels)]
  const wrongName = allNames.find((name) => /[\s\p{C}]/u.test(name) || name.length > 200)
  const namesProblem = allNames.some((name) => /^\*+$/.test(name)) ? t('studio.contentRules.models.everyModel') : wrongName !== undefined ? t('studio.contentRules.models.nameWrong', { name: wrongName }) : allNames.length > NAMES_MOST ? t('studio.contentRules.words.tooMany', { most: NAMES_MOST, number: allNames.length }) : null
  const wrongLabel = allLabels.find((label) => !LABEL_WORD.test(label))
  const labelsProblem = wrongLabel !== undefined ? t('studio.contentRules.models.labelWrong', { label: wrongLabel }) : allLabels.length > LABELS_MOST ? t('studio.contentRules.words.tooMany', { most: LABELS_MOST, number: allLabels.length }) : null
  const field = (name: 'names' | 'labels', value: string, problem: string | null, onChange: (text: string) => void) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.contentRules.models.${name}Label`)}</label>
      <p id={`${id}-${name}-hint`} className="text-label-sm text-secondary">{t(`studio.contentRules.models.${name}Hint`)}</p>
      <textarea
        id={`${id}-${name}`} rows={name === 'names' ? 5 : 2} dir="ltr" value={value} spellCheck={false} aria-invalid={isTouched && problem ? true : undefined} aria-describedby={`${id}-${name}-hint${isTouched && problem ? ` ${id}-${name}-problem` : ''}`}
        onChange={(event) => onChange(event.target.value)} className={`${FIELD} w-full py-1.5 font-mono text-label-sm`} data-rules-lines={name}
      />
      {isTouched && problem && <p id={`${id}-${name}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-rules-problem="">{problem}</p>}
    </div>
  )
  return (
    <ChangeDialog
      name="models" title={t('studio.contentRules.models.change')} about={<p>{t('studio.contentRules.models.about')}</p>} save={edit.save} onClose={onClose}
      change={() => {
        setTouched(true)
        return namesProblem ?? labelsProblem ? null : withModels({ names: differenceOf(was.names, allNames), labels: differenceOf(was.labels, allLabels) })
      }}
    >
      {field('names', names, namesProblem, setNames)}
      {field('labels', labels, labelsProblem, setLabels)}
    </ChangeDialog>
  )
}

// ── keys, hidden orders, and checks that do not answer ───────────────────────

const SECRET = CONTENT_SHAPES.filter((kind) => kind === 'secret')
type Decided<T extends string> = T | 'areas'

export function Others({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'secret' | 'shown' | null>(null)
  const secret = rulesOfKind(rules, 'secret')
  const at = [...Map.groupBy(CONTENT_PLACES, (place) => secret[place])].filter(([rule]) => rule !== 'let_through')
  const shown = rules.content?.shownToPeople ?? []
  const marks = rules.content?.marks ?? {}
  const outside = rules.content?.outsideCheckFails
  const areas = t('studio.contentRules.areasDecide')
  return (
    <Card title={t('studio.contentRules.others.title')} name="others">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1" data-rules-secrets="">
        <div className="min-w-0 flex-1 basis-56 text-label-sm">
          <p className="font-medium">{kindWord(t, 'secret')}</p>
          <p className="text-secondary">{at.length === 0 ? areas : at.map(([rule, places]) => `${happensWord(t, rule, places)}: ${placesWord(t, places)}`).join(' · ')}</p>
        </div>
        {edit && <SecondaryButton onClick={() => setOpen('secret')} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name: kindWord(t, 'secret') })} data-rules-change="secret">{t('studio.contentRules.change')}</SecondaryButton>}
      </div>
      <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
        <h3 className="text-label-sm font-medium">{t('studio.contentRules.marks.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.contentRules.marks.about')}</p>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {ORDER_MARKS.map((mark) => (edit ? (
            <Choice<Decided<MarkRule>>
              key={mark} name={mark} label={markWord(t, mark)} className="justify-between" value={marks[mark] ?? 'areas'} options={[['areas', areas] as const, ...MARK_RULES.map((rule) => [rule, t(`studio.contentRules.marks.then.${rule}`)] as const)]}
              onChange={(rule) => edit.choose((now) => withContent(now, { marks: withField(now.content?.marks, mark, rule === 'areas' ? undefined : rule) }))}
            />
          ) : <Fact key={mark} name={mark} label={markWord(t, mark)}>{marks[mark] ? t(`studio.contentRules.marks.then.${marks[mark]}`) : areas}</Fact>))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
        {edit ? (
          <Choice<Decided<OutsideFails>>
            name="outside" label={t('studio.contentRules.outside.label')} value={outside ?? 'areas'} options={[['areas', areas] as const, ...OUTSIDE_FAILS.map((rule) => [rule, t(`studio.contentRules.outside.${rule}`)] as const)]}
            onChange={(rule) => edit.choose((now) => withContent(now, { outsideCheckFails: rule === 'areas' ? undefined : rule }))} className="max-w-xl"
          />
        ) : <Fact name="outside" label={t('studio.contentRules.outside.label')}>{outside ? t(`studio.contentRules.outside.${outside}`) : areas}</Fact>}
      </div>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-border pt-3" data-rules-shown={shown.length}>
        <div className="min-w-0 flex-1 basis-56 text-label-sm">
          <p className="font-medium">{t('studio.contentRules.shown.title')}</p>
          <p className="text-secondary wrap-anywhere">{shown.length === 0 ? t('studio.contentRules.shown.none') : kindsInWords(t, SHAPES_FOR_PEOPLE.filter((kind) => shown.some((one) => one === kind)))}</p>
        </div>
        {edit && <SecondaryButton onClick={() => setOpen('shown')} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name: t('studio.contentRules.shown.title') })} data-rules-change="shown">{t('studio.contentRules.change')}</SecondaryButton>}
      </div>
      {edit && open === 'secret' && <KindsDialog kinds={SECRET} name="secret" title={kindWord(t, 'secret')} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
      {edit && open === 'shown' && <ShownDialog rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}
/** Undefined takes the field away. */
const withField = <K extends string, T>(fields: Partial<Record<K, T>> | undefined, name: K, value: T | undefined): Partial<Record<K, T>> => {
  const next: Partial<Record<K, T>> = { ...fields }
  delete next[name]
  if (value !== undefined) next[name] = value
  return next
}
const Fact = ({ name, label, children }: { name: string; label: string; children: string }) => (
  <div className="min-w-0 text-label-sm" data-rules-fact={name}><p className="font-medium">{label}</p><p className="text-secondary">{children}</p></div>
)

/** Which kinds the people read who decide. */
function ShownDialog({ rules, edit, onClose }: { rules: Rules; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const [was] = useState<readonly string[]>(rules.content?.shownToPeople ?? [])
  const [is, setIs] = useState(was)
  return (
    <ChangeDialog
      name="shown" title={t('studio.contentRules.shown.title')} about={<p>{t('studio.contentRules.shown.about')}</p>} save={edit.save} onClose={onClose}
      change={() => (now) => {
        const { added, gone } = differenceOf(was, is)
        return withContent(now, { shownToPeople: SHAPES_FOR_PEOPLE.filter((kind) => added.includes(kind) || (now.content?.shownToPeople?.some((one) => one === kind) && !gone.includes(kind))) })
      }}
    >
      <ul role="list" className="grid min-w-0 gap-x-4 sm:grid-cols-2">
        {SHAPES_FOR_PEOPLE.map((kind) => (
          <li key={kind} className="min-w-0">
            <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11">
              <input type="checkbox" checked={is.includes(kind)} onChange={() => setIs(is.includes(kind) ? is.filter((one) => one !== kind) : [...is, kind])} className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none" data-rules-show={kind} />
              <span className="min-w-0 wrap-anywhere">{kindWord(t, kind)}</span>
            </label>
          </li>
        ))}
      </ul>
    </ChangeDialog>
  )
}
