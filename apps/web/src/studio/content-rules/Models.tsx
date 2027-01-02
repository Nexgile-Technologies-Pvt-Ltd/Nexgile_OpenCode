/** Which models the agents may ask (SAF-1): by their names, by the labels of their connection, and to whom and to where no text goes (BLD-1). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DATA_PLACES, MAKERS_OF_RULES } from '@nexgile/agent-spec/model-makers'
import { written } from '@nexgile/agent-spec/signs'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useGap } from '../gaps'
import { FIELD, LABEL } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { Card, type CardProps, ChangeDialog, placeOf, SMALL_BUTTON } from './parts'
import { differenceOf, linesOf, type Rules, withModels } from './rules'
import { makerWord, wherePlaceWord } from './words'

type Edit = NonNullable<CardProps['edit']>

const [NAMES_MOST, LABELS_MOST] = [200, 20]
const LABEL_WORD = /^[a-z0-9][a-z0-9-]{0,62}$/

export function Models({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { names = [], labels = [], notFrom = [], notIn = [] } = rules.models ?? {}
  return (
    <Card title={t('studio.contentRules.models.title')} name="models" aside={edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t('studio.contentRules.models.change')} data-rules-change="models">{t('studio.contentRules.change')}</SecondaryButton>}>
      <p className="text-label-sm text-secondary">{t('studio.contentRules.models.about')}</p>
      {names.length === 0 ? <p className="text-label-sm" data-rules-none="models">{t(notFrom.length + notIn.length === 0 ? 'studio.contentRules.models.all' : 'studio.contentRules.models.allOthers')}</p> : (
        <ul role="list" className="flex min-w-0 flex-wrap gap-1.5" data-rules-models={names.length}>
          {names.map((name) => <li key={name} className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 font-mono text-label-sm wrap-anywhere">{written(name)}</li>)}
        </ul>
      )}
      {labels.length > 0 && <p className="text-label-sm wrap-anywhere" data-rules-labels="">{t('studio.contentRules.models.labels', { labels: formatList(labels) })}</p>}
      {notFrom.length > 0 && <p className="text-label-sm wrap-anywhere" data-rules-not-from="">{t('studio.contentRules.models.notFrom', { names: formatList(notFrom.map((id) => makerWord(id))) })}</p>}
      {notIn.length > 0 && <p className="text-label-sm wrap-anywhere" data-rules-not-in="">{t('studio.contentRules.models.notIn', { places: formatList(notIn.map((place) => wherePlaceWord(t, place))) })}</p>}
      {edit && isOpen && <ModelsDialog rules={rules} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

const TICK = 'flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11'

function ModelsDialog({ rules, edit, onClose }: { rules: Rules; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [was] = useState(() => ({ names: rules.models?.names ?? [], labels: rules.models?.labels ?? [], notFrom: rules.models?.notFrom ?? [], notIn: rules.models?.notIn ?? [] }))
  const { fields, type, forget } = useUnsentFields(placeOf(edit, 'models'), { names: was.names.join('\n'), labels: was.labels.join('\n'), notFrom: was.notFrom.join('\n'), notIn: was.notIn.join('\n') })
  const [isTouched, setTouched] = useState(false)
  // what a version says already is shown, whether the part is on or not
  const isOn = useGap('mdl', edit.orgId) || was.notFrom.length + was.notIn.length > 0
  const [allNames, allLabels, notFrom, notIn] = [linesOf(fields.names), linesOf(fields.labels), linesOf(fields.notFrom), linesOf(fields.notIn)]
  const wrongName = allNames.find((name) => /[\s\p{C}]/u.test(name) || name.length > 200)
  const namesProblem = allNames.some((name) => /^\*+$/.test(name)) ? t('studio.contentRules.models.everyModel') : wrongName !== undefined ? t('studio.contentRules.models.nameWrong', { name: wrongName }) : allNames.length > NAMES_MOST ? t('studio.contentRules.words.tooMany', { most: NAMES_MOST, number: formatNumber(allNames.length) }) : null
  const wrongLabel = allLabels.find((label) => !LABEL_WORD.test(label))
  const labelsProblem = wrongLabel !== undefined ? t('studio.contentRules.models.labelWrong', { label: wrongLabel }) : allLabels.length > LABELS_MOST ? t('studio.contentRules.words.tooMany', { most: LABELS_MOST, number: formatNumber(allLabels.length) }) : null
  const field = (name: 'names' | 'labels', value: string, problem: string | null) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.contentRules.models.${name}Label`)}</label>
      <p id={`${id}-${name}-hint`} className="text-label-sm text-secondary">{t(`studio.contentRules.models.${name}Hint`)}</p>
      <textarea
        id={`${id}-${name}`} rows={name === 'names' ? 5 : 2} dir="ltr" value={value} spellCheck={false} aria-invalid={isTouched && problem ? true : undefined} aria-describedby={`${id}-${name}-hint${isTouched && problem ? ` ${id}-${name}-problem` : ''}`}
        onChange={(event) => type(name, event.target.value)} className={`${FIELD} w-full py-1.5 font-mono text-label-sm`} data-rules-lines={name}
      />
      {isTouched && problem && <p id={`${id}-${name}-problem`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-rules-problem="">{problem}</p>}
    </div>
  )
  const ticks = <T extends string>(name: 'notFrom' | 'notIn', all: readonly T[], ticked: readonly string[], word: (one: T) => string) => (
    <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={`${id}-${name}-hint`} data-rules-ticks={name}>
      <legend className={LABEL}>{t(`studio.contentRules.models.${name}Label`)}</legend>
      <p id={`${id}-${name}-hint`} className="text-label-sm text-secondary">{t(`studio.contentRules.models.${name}Hint`)}</p>
      <ul role="list" className="grid min-w-0 gap-x-4 sm:grid-cols-2">
        {all.map((one) => (
          <li key={one} className="min-w-0">
            <label className={TICK}>
              <input
                type="checkbox" checked={ticked.includes(one)} onChange={() => type(name, all.filter((other) => (other === one) !== ticked.includes(other)).join('\n'))}
                className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none" data-rules-tick={one}
              />
              <span className="min-w-0 wrap-anywhere">{word(one)}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  )
  return (
    <ChangeDialog
      name="models" title={t('studio.contentRules.models.change')} about={<p>{t('studio.contentRules.models.about')}</p>} save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        if (namesProblem ?? labelsProblem) return null
        return withModels({ names: differenceOf(was.names, allNames), labels: differenceOf(was.labels, allLabels), notFrom: differenceOf(was.notFrom, notFrom), notIn: differenceOf(was.notIn, notIn) })
      }}
    >
      {field('names', fields.names, namesProblem)}
      {field('labels', fields.labels, labelsProblem)}
      {isOn && ticks('notFrom', MAKERS_OF_RULES, notFrom, makerWord)}
      {isOn && ticks('notIn', DATA_PLACES, notIn, (place) => wherePlaceWord(t, place))}
    </ChangeDialog>
  )
}
