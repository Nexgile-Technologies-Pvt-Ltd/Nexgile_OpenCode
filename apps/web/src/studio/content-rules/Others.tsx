/** The rest of what a version can say (SAF-1): what happens with keys, with hidden orders, when a check does not answer, and with a file for somebody outside. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTENT_PLACES, CONTENT_SHAPES, FILE_EXTRA_RULES, FILE_EXTRAS, type FileExtraRule, MARK_RULES, type MarkRule, ORDER_MARKS, OUTSIDE_FAILS, type OutsideFails, KINDS_FOR_PEOPLE } from '@nexgile/agent-spec/content'
import { SecondaryButton } from '../../pages/page-parts'
import { Card, type CardProps, ChangeDialog, Choice, Fact, SMALL_BUTTON } from './parts'
import { KindsDialog } from './PersonalData'
import { differenceOf, type Rules, rulesOfKind, withContent } from './rules'
import { happensWord, kindsInWords, kindWord, markWord, placesWord } from './words'

type Edit = NonNullable<CardProps['edit']>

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
  const files = rules.content?.filesToOutside ?? {}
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
      <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-rules-files="">
        <h3 className="text-label-sm font-medium">{t('studio.contentRules.filesOutside.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.contentRules.filesOutside.about')}</p>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {FILE_EXTRAS.map((what) => (edit ? (
            <Choice<Decided<FileExtraRule>>
              key={what} name={`file-${what}`} label={t(`studio.contentRules.filesOutside.${what}`)} className="justify-between" value={files[what] ?? 'areas'} options={[['areas', areas] as const, ...FILE_EXTRA_RULES.map((rule) => [rule, t(`studio.contentRules.filesOutside.then.${rule}`)] as const)]}
              onChange={(rule) => edit.choose((now) => withContent(now, { filesToOutside: withField(now.content?.filesToOutside, what, rule === 'areas' ? undefined : rule) }))}
            />
          ) : <Fact key={what} name={`file-${what}`} label={t(`studio.contentRules.filesOutside.${what}`)}>{files[what] ? t(`studio.contentRules.filesOutside.then.${files[what]}`) : areas}</Fact>))}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-border pt-3" data-rules-shown={shown.length}>
        <div className="min-w-0 flex-1 basis-56 text-label-sm">
          <p className="font-medium">{t('studio.contentRules.shown.title')}</p>
          <p className="text-secondary wrap-anywhere">{shown.length === 0 ? t('studio.contentRules.shown.none') : kindsInWords(t, KINDS_FOR_PEOPLE.filter((kind) => shown.some((one) => one === kind)))}</p>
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
        return withContent(now, { shownToPeople: KINDS_FOR_PEOPLE.filter((kind) => added.includes(kind) || (now.content?.shownToPeople?.some((one) => one === kind) && !gone.includes(kind))) })
      }}
    >
      <ul role="list" className="grid min-w-0 gap-x-4 sm:grid-cols-2">
        {KINDS_FOR_PEOPLE.map((kind) => (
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
