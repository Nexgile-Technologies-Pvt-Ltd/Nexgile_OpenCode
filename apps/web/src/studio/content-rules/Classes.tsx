/**
 * Classes of information such as PROTECTED (GRD-3, docs/agents/classes-of-information.md): which models read a text of a class, where it goes, and who sees
 * it. The same card stands on the page of the laws, where nobody changes it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { CLASS_LIMITS, type ClassNames, type ClassRule, INFORMATION_CLASSES, type InformationClass, isClassName, nameOfClass } from '@nexgile/agent-spec/classes'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { studioContentRulesPath } from '../paths'
import { useUnsentFields } from '../unsent'
import { Lines } from './Lists'
import { Card, type CardProps, ChangeDialog, Choice, Fact, placeOf, SMALL_BUTTON } from './parts'
import { classesLeft, classRulesOf, linesOf, type Rules, withClassRule, withUnmarked } from './rules'
import { classRuleWords } from './words'

type Edit = NonNullable<CardProps['edit']>

/** The higher, the more it stands out. */
const LOOKS: Readonly<Record<InformationClass, string>> = {
  unofficial: 'bg-fill-selected text-secondary', official: 'bg-success-tint text-success', 'official-sensitive': 'bg-info-tint text-info',
  protected: 'bg-destructive-tint text-destructive', secret: 'bg-destructive-tint text-destructive', 'top-secret': 'bg-destructive-tint text-destructive',
}
export const ClassMark = ({ of }: { of: InformationClass }) => <span className={`inline-block shrink-0 rounded-full px-2.5 py-0.5 text-label-sm font-medium ${LOOKS[of]}`} data-class-mark={of}>{nameOfClass(of)}</span>

/** `slug`: on a page where nobody changes them, the way to the page where somebody does. */
export function Classes({ rules, edit, slug }: CardProps & { slug?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<ClassRule | 'new' | null>(null)
  const classes = classRulesOf(rules)
  const all = classes?.rules ?? []
  const noClass = t('studio.contentRules.classes.noClass')
  const left = classesLeft(rules)
  return (
    <Card title={t('studio.contentRules.classes.title')} name="classes">
      <ul role="list" aria-label={t('studio.contentRules.classes.known')} className="flex min-w-0 flex-wrap gap-1.5">
        {INFORMATION_CLASSES.map((one) => <li key={one}><ClassMark of={one} /></li>)}
      </ul>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.classes.about')}</p>
      {all.length === 0 && <p className="text-label-sm" data-rules-none="classes">{t('studio.contentRules.classes.none')}</p>}
      {all.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {all.map((rule) => {
            const name = nameOfClass(rule.from)
            return (
              <li key={rule.from} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 py-2.5" data-rules-entry={rule.from}>
                <p className="min-w-0 flex-1 basis-56 text-label-sm wrap-anywhere">{classRuleWords(t, rule)}</p>
                {edit && (
                  <div className="flex shrink-0 gap-2">
                    <SecondaryButton onClick={() => setOpen(rule)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.checks.changeOf', { name })} data-rules-change={rule.from}>{t('studio.contentRules.change')}</SecondaryButton>
                    <SecondaryButton onClick={() => edit.choose(withClassRule(rule, null))} className="grid size-8 shrink-0 place-items-center !p-0 max-md:size-11" aria-label={t('studio.contentRules.removeOf', { name })} data-rules-remove={rule.from}><X aria-hidden="true" className="size-4" /></SecondaryButton>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {all.length > 0 && (edit ? (
        <Choice<InformationClass | 'none'>
          name="class-unmarked" label={t('studio.contentRules.classes.unmarked')} value={classes?.unmarked ?? 'none'} options={[['none', noClass] as const, ...INFORMATION_CLASSES.map((one) => [one, nameOfClass(one)] as const)]}
          onChange={(one) => edit.choose(withUnmarked(one === 'none' ? null : one))} className="max-w-xl"
        />
      ) : <Fact name="class-unmarked" label={t('studio.contentRules.classes.unmarked')}>{classes?.unmarked ? nameOfClass(classes.unmarked) : noClass}</Fact>)}
      {edit && left.length > 0 && (
        <SecondaryButton onClick={() => setOpen('new')} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5 self-start`} data-rules-add="class"><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.contentRules.classes.add')}</SecondaryButton>
      )}
      {slug !== undefined && <ShellLink href={studioContentRulesPath(slug)} className={`${LINK} inline-flex min-h-6 items-center self-start max-md:min-h-11`} data-rules-to="classes">{t('studio.contentRules.classes.toRules')}</ShellLink>}
      {edit && open && <ClassDialog rule={open === 'new' ? null : open} rules={rules} edit={edit} onClose={() => setOpen(null)} />}
    </Card>
  )
}

const GOES = [['every', 'studio.contentRules.classes.goes.every'], ['none', 'studio.contentRules.classes.goes.none'], ['some', 'studio.contentRules.classes.goes.some']] as const
type Goes = (typeof GOES)[number][0]
const LISTS = {
  connections: ['studio.contentRules.classes.connectionsLabel', 'studio.contentRules.classes.connectionsHint'],
  labels: ['studio.contentRules.classes.labelsLabel', 'studio.contentRules.classes.labelsHint'],
  systems: ['studio.contentRules.classes.systemsLabel', 'studio.contentRules.classes.systemsHint'],
  roles: ['studio.contentRules.classes.rolesLabel', 'studio.contentRules.classes.rolesHint'],
} as const satisfies Record<ClassNames, readonly [label: string, hint: string]>

function ClassDialog({ rule, rules, edit, onClose }: { rule: ClassRule | null; rules: Rules; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  // the rule that is changed keeps its place in the list, and a new one takes a class that has none
  const [left] = useState(() => INFORMATION_CLASSES.filter((one) => one === rule?.from || classesLeft(rules).includes(one)))
  const [from, setFrom] = useState<InformationClass>(rule?.from ?? (left.includes('protected') ? 'protected' : left[0]!))
  const [goes, setGoes] = useState<Goes>(rule?.systems === undefined ? 'every' : rule.systems.length === 0 ? 'none' : 'some')
  const { fields, type, forget } = useUnsentFields(placeOf(edit, 'class', rule?.from), {
    connections: (rule?.models?.connections ?? []).join('\n'), labels: (rule?.models?.labels ?? []).join('\n'), systems: (rule?.systems ?? []).join('\n'), roles: (rule?.roles ?? []).join('\n'),
  })
  const [isTouched, setTouched] = useState(false)
  const lists = { connections: linesOf(fields.connections), labels: linesOf(fields.labels), systems: goes === 'some' ? linesOf(fields.systems) : [], roles: linesOf(fields.roles) }
  const problemOf = (list: ClassNames): string | null => {
    const [names, wrong] = [lists[list], lists[list].find((name) => !isClassName(list, name))]
    if (wrong !== undefined) return t(list === 'systems' ? 'studio.contentRules.classes.systemWrong' : 'studio.contentRules.classes.nameWrong', { name: written(wrong.slice(0, 80)) })
    if (names.length > CLASS_LIMITS.names) return t('studio.contentRules.words.tooMany', { most: formatNumber(CLASS_LIMITS.names), number: formatNumber(names.length) })
    return list === 'systems' && goes === 'some' && names.length === 0 ? t('studio.contentRules.classes.systemsMissing') : null
  }
  const saysNothing = lists.connections.length + lists.labels.length + lists.roles.length === 0 && goes === 'every'
  const some = (names: string[]) => (names.length > 0 ? names : undefined)
  const [connections, labels, roles] = [some(lists.connections), some(lists.labels), some(lists.roles)]
  const lines = (list: ClassNames, rows: number) => (
    <Lines
      id={`${id}-${list}`} name={`class-${list}`} label={t(LISTS[list][0])} hint={t(LISTS[list][1])} value={fields[list]} rows={rows}
      problem={isTouched ? problemOf(list) : null} onChange={(text) => type(list, text)}
    />
  )
  return (
    <ChangeDialog
      name="class" title={rule ? t('studio.contentRules.classes.changeTitle', { class: nameOfClass(rule.from) }) : t('studio.contentRules.classes.add')} about={<p>{t('studio.contentRules.classes.how')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        if (saysNothing || (Object.keys(LISTS) as ClassNames[]).some((list) => problemOf(list) !== null)) return null
        return withClassRule(rule, { from, ...((connections ?? labels) && { models: { ...(connections && { connections }), ...(labels && { labels }) } }), ...(goes !== 'every' && { systems: lists.systems }), ...(roles && { roles }) })
      }}
    >
      <Choice<InformationClass> name="class-from" label={t('studio.contentRules.classes.fromLabel')} value={from} options={left.map((one) => [one, nameOfClass(one)] as const)} onChange={setFrom} />
      {lines('connections', 2)}
      {lines('labels', 2)}
      <Choice<Goes> name="class-goes" label={t('studio.contentRules.classes.goesLabel')} value={goes} options={GOES.map(([one, words]) => [one, t(words)] as const)} onChange={setGoes} />
      {goes === 'some' && lines('systems', 3)}
      {lines('roles', 2)}
      {isTouched && saysNothing && <p role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.classes.saysNothing')}</p>}
    </ChangeDialog>
  )
}
