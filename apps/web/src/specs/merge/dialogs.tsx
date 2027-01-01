/** RPL-8: the dialogs of the page of products that become one. A refused change says why in its dialog, and what was typed stays. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import {
  MERGE_RISKS,
  PRODUCT_MERGE_LIMITS,
  type FeatureTreeNode,
  type MergeRisk,
  type MergeTreeMade,
  type ProductMerge,
  type ProductMergeChanged,
  type ProductMergeRow,
  type ProductMergeTree,
  type SpecProject,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { projectsApart, withNames } from '../by-name'
import { PeopleNotRead } from '../components/lists-not-read'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useEditVersion, useEditVersions } from '../edit-version'
import { everyPage, pageAt } from '../every-page'
import { sendUnlessSo } from '../hooks/already-so'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { OwnerOptions, type Members } from '../open-points/parts'
import { Text, useSave } from '../parity/closing/dialogs'
import { FolderSelect, offered, OnceNotRead, useOnce } from '../parity/dialogs'
import { describedBy, Field } from '../parity/parts'
import { andMore, NAMED_IN_SENTENCE } from '../some-of'
import { changeFields, choiceFields, chooseBody, chosenFields, LETTERS, mergeProblem, nameOfSide, pickOf, promisesLost, reasonFault, refOf, RISK_KEYS, rowChange, rowFaults, rowFields, rowForm, sideOfPick, sidesInAll, stillIn, tooLong, type Fault, type FeatureForm, type Choice } from './model'

export interface MergeParams {
  orgId: string
  projectId: string
  mergeId: string
}
interface Common {
  client: SpecsClient
  params: MergeParams
  merge: ProductMerge
  onClose(): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}
interface RowsProps extends Common {
  onChanged(answer: ProductMergeChanged): void
}
const NOTE = 'rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm'
const focusOn = (id: string) => document.getElementById(id)?.focus()
const useWords = () => {
  const { t } = useTranslation()
  return (f: Fault | null | undefined): string | null => (f ? t(f.key, f.values) : null)
}

function Buttons({ busy, save, off = false, onClose }: { busy: boolean; save: string; off?: boolean; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      <PrimaryButton type="submit" disabled={busy || off} aria-disabled={busy || off} data-merge-save="">{busy ? t('specs.parity.form.saving') : save}</PrimaryButton>
    </>
  )
}
const nameFault = (name: string): Fault | null => {
  const n = name.trim().length
  return n === 0 ? { key: 'specs.productMerge.start.nameMissing' } : n > PRODUCT_MERGE_LIMITS.nameChars ? tooLong(PRODUCT_MERGE_LIMITS.nameChars) : null
}

// ---- starting ----

interface SideForm {
  key: number
  project: string
  folder: string
}

/** One product: its project, and the folder of its features when only that is brought in. */
function SideFields({ id, place, side, projects, here, orgId, client, busy, fault, folderFault, onChange, onRemove }: { id: string; place: number; side: SideForm; projects: readonly SpecProject[] | null; here: { id: string; nodes: readonly FeatureTreeNode[] | null }; orgId: string; client: SpecsClient; busy: boolean; fault: string | null; folderFault: string | null; onChange(side: SideForm): void; onRemove: (() => void) | null }) {
  const { t } = useTranslation()
  const same = side.project === here.id
  const tree = useOnce<readonly FeatureTreeNode[]>(side.project && !same ? async () => (await client.call('specs.features.tree', { params: { orgId, projectId: side.project } })).items : null, `side:${side.project}`)
  const letter = Object.values(LETTERS)[place]!
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-merge-start-side={place}>
      <legend className="px-1 text-label-sm font-medium">{t('specs.productMerge.start.product', { letter })}</legend>
      <Field id={`${id}-project`} label={t('specs.productMerge.start.project')} fault={fault}>
        <select id={`${id}-project`} className={SPECS_FIELD} value={side.project} disabled={busy} aria-busy={projects === null} onChange={(event) => onChange({ ...side, project: event.target.value, folder: '' })} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(`${id}-project`, false, fault !== null)}>
          <option value="">{t(projects === null ? 'specs.parity.form.reading' : 'specs.parity.form.chooseProject')}</option>
          {withNames(projects ?? [], projectsApart(projects ?? [])).map((p) => <option key={p.id} value={p.id}>{p.id === here.id ? t('specs.parity.form.thisProject', { name: p.name }) : p.name}</option>)}
        </select>
      </Field>
      {side.project !== '' && (
        <Field id={`${id}-folder`} label={t('specs.productMerge.start.folder')} fault={folderFault}>
          <FolderSelect id={`${id}-folder`} nodes={same ? here.nodes : offered(tree)} value={side.folder} onChange={(folder) => onChange({ ...side, folder })} disabled={busy} whole={!same} fault={folderFault} />
        </Field>
      )}
      {onRemove && <SecondaryButton className="w-fit gap-1.5" disabled={busy} onClick={onRemove} data-merge-start-less=""><X aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.start.less', { letter })}</SecondaryButton>}
      <OnceNotRead of={[tree]} />
    </fieldset>
  )
}

export function StartDialog({ orgId, project, client, onClose, onStarted }: { orgId: string; project: { id: string; name: string }; client: SpecsClient; onClose(): void; onStarted(merge: ProductMerge): void }) {
  const { t } = useTranslation()
  const words = useWords()
  const id = useId()
  const { busy, problem, run } = useSave(() => undefined, mergeProblem)
  const keyOf = useRequestKey()
  const [touched, setTouched] = useState(false)
  const [name, setName] = useState('')
  const [sides, setSides] = useState<readonly SideForm[]>([{ key: 0, project: '', folder: '' }, { key: 1, project: '', folder: '' }])
  const [target, setTarget] = useState('')
  const projects = useOnce<SpecProject[]>(() => everyPage((cursor) => client.call('specs.projects.list', { params: { orgId }, query: pageAt(cursor) })), 'projects')
  const here = useOnce<readonly FeatureTreeNode[]>(async () => (await client.call('specs.features.tree', { params: { orgId, projectId: project.id } })).items, `here:${project.id}`)
  // a part of this project can only become another part of it
  const within = sides.some((s) => s.project === project.id)
  const faults = {
    name: words(nameFault(name)),
    ...Object.fromEntries(sides.flatMap((s) => [[`${s.key}-project`, s.project === '' ? t('specs.productMerge.start.projectMissing') : null], [`${s.key}-folder`, s.project === project.id && s.folder === '' ? t('specs.productMerge.start.partMissing') : null]])),
    target: within && target === '' ? t('specs.productMerge.start.partMissing') : null,
  } as Record<string, string | null>
  const shown = (field: string) => (touched ? (faults[field] ?? null) : null)
  const change = (side: SideForm) => setSides((now) => now.map((s) => (s.key === side.key ? side : s)))
  return (
    <SettingsDialog
      name="merge-start"
      title={t('specs.productMerge.start.title')}
      description={<p>{t('specs.productMerge.start.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        const first = Object.keys(faults).find((f) => faults[f] !== null)
        if (first) return focusOn(`${id}-${first}`)
        const body = { name: name.trim(), sides: sides.map((s) => ({ projectId: s.project, folderId: s.folder || null })), targetFolderId: target || null }
        void run(async () => onStarted(await client.call('specs.productMerges.create', { params: { orgId, projectId: project.id }, body }, { idempotencyKey: keyOf(body) })))
      }}
      actions={<Buttons busy={busy} save={t('specs.productMerge.start.save')} onClose={onClose} />}
    >
      <Text id={`${id}-name`} label={t('specs.productMerge.start.name')} hint={t('specs.productMerge.start.nameHint')} fault={shown('name')} value={name} busy={busy} focus onChange={setName} />
      {sides.map((s, place) => (
        <SideFields key={s.key} id={`${id}-${s.key}`} place={place} side={s} projects={offered(projects)} here={{ id: project.id, nodes: offered(here) }} orgId={orgId} client={client} busy={busy} fault={shown(`${s.key}-project`)} folderFault={shown(`${s.key}-folder`)} onChange={change} onRemove={sides.length > 2 ? () => setSides((now) => now.filter((x) => x.key !== s.key)) : null} />
      ))}
      {sides.length < PRODUCT_MERGE_LIMITS.sides && (
        <SecondaryButton className="w-fit gap-1.5" disabled={busy} onClick={() => setSides((now) => [...now, { key: Math.max(...now.map((s) => s.key)) + 1, project: '', folder: '' }])} data-merge-start-more=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.start.more')}</SecondaryButton>
      )}
      <Field id={`${id}-target`} label={t('specs.productMerge.start.target', { name: project.name })} hint={t('specs.productMerge.start.targetHint')} fault={shown('target')}>
        <FolderSelect id={`${id}-target`} nodes={offered(here)} value={target} onChange={setTarget} disabled={busy} whole={!within} wholeLabel={t('specs.productMerge.start.top')} fault={shown('target')} />
      </Field>
      <OnceNotRead of={[projects, here]} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function RenameDialog({ client, params, merge, onClose, onStale, onSaved }: Common & { onSaved(merge: ProductMerge): void }) {
  const { t } = useTranslation()
  const words = useWords()
  const id = useId()
  const { busy, problem, run } = useSave(onStale, mergeProblem)
  const [opened] = useState(merge)
  const versionOf = useEditVersion(opened)
  const [name, setName] = useState(merge.name)
  const [touched, setTouched] = useState(false)
  const fault = nameFault(name)
  return (
    <SettingsDialog
      name="merge-rename"
      title={t('specs.productMerge.rename.title')}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return focusOn(`${id}-name`)
        if (name.trim() === merge.name) return onClose()
        const body = { name: name.trim() }
        const version = versionOf(opened, merge, body)
        void run(async () => onSaved(await client.call('specs.productMerges.update', { params, body: { ...body, version } })))
      }}
      actions={<Buttons busy={busy} save={t('specs.parity.form.save')} onClose={onClose} />}
    >
      <Text id={`${id}-name`} label={t('specs.productMerge.start.name')} fault={touched ? words(fault) : null} value={name} busy={busy} focus onChange={setName} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ---- choosing ----

/** Take it from one product, build it new, or drop it: for one row, or for all that are ticked. */
export function ChooseDialog({ client, params, merge, rows, members, me, onClose, onStale, onChanged }: RowsProps & { rows: readonly ProductMergeRow[]; members: Members; me: string }) {
  const { t } = useTranslation()
  const words = useWords()
  const id = useId()
  const { busy, problem, run } = useSave(onStale, mergeProblem)
  const one = rows.length === 1 ? rows[0]! : null
  // a choice that somebody else made meanwhile is not written over without a word
  const [opened] = useState(rows)
  const versionOf = useEditVersions(opened, choiceFields)
  const [pick, setPick] = useState<Choice | null>(pickOf(one?.choice ?? null))
  const [reason, setReason] = useState(one?.choice?.reason ?? '')
  const [owner, setOwner] = useState(one?.choice?.owner?.id ?? me)
  const [touched, setTouched] = useState(false)
  const sides = sidesInAll(rows, merge)
  const picks: Array<[Choice, string, ReactNode]> = [
    ...sides.map((side): [Choice, string, ReactNode] => [`side:${side}`, t('specs.productMerge.choice.side', { name: nameOfSide(merge, side) }), one ? one.features.filter((f) => f.side === side).map((f) => f.title).join(', ') : null]),
    ['new', t('specs.productMerge.choice.new'), t('specs.productMerge.choose.newHint')],
    ['drop', t('specs.productMerge.choice.drop'), t('specs.productMerge.choose.dropHint')],
  ]
  const known = pick !== null && picks.some(([p]) => p === pick) ? pick : null
  const lost = promisesLost(rows, known)
  const fault = reasonFault(reason)
  return (
    <SettingsDialog
      name="merge-choose"
      title={one ? t('specs.productMerge.choose.title', { name: one.name }) : t('specs.productMerge.choose.titleMany', { count: rows.length, formatted: formatNumber(rows.length) })}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (known === null) return focusOn(`${id}-${picks[0]![0]}`)
        if (fault) return focusOn(`${id}-reason`)
        const seen = rows.map((r) => ({ id: r.id, version: versionOf(r, chosenFields(opened.find((o) => o.id === r.id) ?? r, { pick: known, reason, owner })) }))
        void run(async () => onChanged(await client.call('specs.productMerges.choose', { params, body: chooseBody(seen, known, reason, owner) })))
      }}
      actions={<Buttons busy={busy} save={t('specs.productMerge.choose.save')} onClose={onClose} />}
    >
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={touched && known === null ? `${id}-pick-fault` : undefined}>
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.productMerge.choose.what')}</legend>
        {picks.map(([p, label, hint], n) => (
          <label key={p} className="flex min-w-0 items-start gap-2 text-label-sm" data-merge-pick={p}>
            <input id={`${id}-${p}`} type="radio" name={`${id}-pick`} className="mt-0.5 size-4 shrink-0" autoFocus={known === null ? n === 0 : p === known} checked={known === p} disabled={busy} onChange={() => setPick(p)} />
            <span className="min-w-0 wrap-anywhere">{label}{hint && <span className="block text-foreground/70">{hint}</span>}</span>
          </label>
        ))}
        {touched && known === null && <p id={`${id}-pick-fault`} className="text-label-sm text-destructive">{t('specs.productMerge.choose.whatMissing')}</p>}
        {sides.length < merge.sides.length && !one && <p className="text-label-sm text-foreground/70">{t('specs.productMerge.choose.notAll')}</p>}
      </fieldset>
      {lost.length > 0 && (
        <div role="status" className={NOTE} data-merge-lost={lost.length}>
          <p>{t(sideOfPick(known!) === null && known === 'drop' ? 'specs.productMerge.choose.promisedDropped' : 'specs.productMerge.choose.promisedOther', { count: lost.length, formatted: formatNumber(lost.length) })}</p>
          <ul className="list-disc ps-5">{lost.slice(0, NAMED_IN_SENTENCE).map(({ row, feature }) => <li key={feature.id} className="wrap-anywhere">{t('specs.productMerge.choose.promisedFeature', { feature: feature.title, product: nameOfSide(merge, feature.side), row: row.name })}</li>)}{lost.length > NAMED_IN_SENTENCE && <li>{andMore(lost.length, NAMED_IN_SENTENCE, t)}</li>}</ul>
        </div>
      )}
      <Text id={`${id}-reason`} label={t('specs.productMerge.choose.reason')} hint={t('specs.productMerge.choose.reasonHint')} fault={touched ? words(fault) : null} value={reason} busy={busy} long onChange={setReason} />
      <Field id={`${id}-owner`} label={t('specs.productMerge.choose.owner')} hint={t('specs.productMerge.choose.ownerHint')}>
        <select id={`${id}-owner`} className={SPECS_FIELD} value={owner} disabled={busy} aria-describedby={describedBy(`${id}-owner`, true, false)} onChange={(event) => setOwner(event.target.value)}>
          <OwnerOptions members={members} me={me} value={owner} valueName={one?.choice?.owner?.name ?? null} others nobody={false} />
        </select>
      </Field>
      <PeopleNotRead client={client} orgId={params.orgId} projectId={params.projectId} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The row is without a choice again. */
export function TakeBackDialog({ client, params, row, onClose, onStale, onChanged }: RowsProps & { row: ProductMergeRow }) {
  const { t } = useTranslation()
  const [opened] = useState(row)
  const versionOf = useEditVersions([opened], choiceFields)
  return (
    <ConfirmDialog
      name="merge-open"
      title={t('specs.productMerge.takeBack.title', { name: opened.name })}
      description={<p>{t('specs.productMerge.takeBack.intro')}</p>}
      confirmLabel={t('specs.productMerge.choose.takeBack')}
      busyLabel={t('specs.parity.form.saving')}
      describe={(error) => {
        const found = mergeProblem(error)
        if (found.stale) onStale()
        return found
      }}
      onClose={onClose}
      onConfirm={async () => onChanged(await client.call('specs.productMerges.choose', { params, body: { rows: [{ id: row.id, version: versionOf(row, chosenFields(opened, null)) }], choice: 'open' } }))}
    />
  )
}

/** The facts that people know and no document says, the name in the target, and the difference in a person's own words. */
export function RowDialog({ client, params, merge, row, onClose, onStale, onChanged }: RowsProps & { row: ProductMergeRow }) {
  const { t } = useTranslation()
  const words = useWords()
  const id = useId()
  const { busy, problem, run } = useSave(onStale, mergeProblem)
  // only what differs from what the person saw is sent: what somebody else typed meanwhile stays
  const [opened] = useState(row)
  const versionOf = useEditVersion(opened, rowFields)
  const [form, setForm] = useState(() => rowForm(row))
  const [touched, setTouched] = useState(false)
  const faults = rowFaults(form)
  const shown = (field: string) => (touched ? words(faults.get(field)) : null)
  const set = (feature: string, change: Partial<FeatureForm>) => setForm((now) => ({ ...now, features: { ...now.features, [feature]: { ...now.features[feature]!, ...change } } }))
  return (
    <SettingsDialog
      name="merge-row"
      title={t('specs.productMerge.row.editTitle', { name: row.name })}
      description={<p>{t('specs.productMerge.row.editIntro')}</p>}
      busy={busy}
      wide="lg"
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        const first = [...faults.keys()][0]
        if (first) return focusOn(`${id}-${first}`)
        const body = rowChange(opened, form, row)
        if (body === null) return onClose()
        const version = versionOf(opened, row, changeFields(body))
        const send = () => client.call('specs.productMerges.updateRow', { params: { ...params, rowId: row.id }, body: { ...body, version } })
        // by the title of a feature, which stays: the name of the row may be what changed
        const read = async (): Promise<ProductMergeChanged> => {
          const [merge, found] = await Promise.all([client.call('specs.productMerges.get', { params }), client.call('specs.productMerges.rows', { params, query: { q: row.features[0]!.title.slice(0, 200), limit: 100 } })])
          return { merge, rows: found.items.filter((r) => r.id === row.id), gone: [] }
        }
        void run(async () => onChanged(await sendUnlessSo(changeFields(body), send, read, ({ rows }) => rows[0] && rowFields(rows[0]))))
      }}
      actions={<Buttons busy={busy} save={t('specs.parity.form.save')} onClose={onClose} />}
    >
      {!row.made?.document && <Text id={`${id}-name`} label={t('specs.productMerge.row.newName')} hint={t('specs.productMerge.row.newNameHint')} fault={shown('name')} value={form.name} busy={busy} focus onChange={(name) => setForm({ ...form, name })} />}
      {stillIn(opened, row).map((f) => {
        const own = form.features[f.id]!
        const at = (field: string) => `${id}-${field}:${f.id}`
        return (
          <fieldset key={f.id} className="grid min-w-0 gap-3 rounded-md border border-border p-3 sm:grid-cols-2" data-merge-facts={f.side}>
            <legend className="px-1 text-label-sm font-medium wrap-anywhere">{t('specs.productMerge.row.factsOf', { feature: f.title, product: nameOfSide(merge, f.side) })}</legend>
            <Text id={at('customers')} label={t('specs.productMerge.row.customers')} fault={shown(`customers:${f.id}`)} value={own.customers} busy={busy} onChange={(customers) => set(f.id, { customers })} />
            <Text id={at('since')} label={t('specs.productMerge.row.since')} fault={shown(`since:${f.id}`)} value={own.since} busy={busy} onChange={(since) => set(f.id, { since })} />
            <Field id={at('risk')} label={t('specs.productMerge.row.risk')}>
              <select id={at('risk')} className={SPECS_FIELD} value={own.risk} disabled={busy} onChange={(event) => set(f.id, { risk: event.target.value as MergeRisk | '' })}>
                <option value="">{t('specs.productMerge.row.notSaid')}</option>
                {MERGE_RISKS.map((r) => <option key={r} value={r}>{t(RISK_KEYS[r])}</option>)}
              </select>
            </Field>
            <Text id={at('cost')} label={t('specs.productMerge.row.cost')} fault={shown(`cost:${f.id}`)} value={own.cost} busy={busy} onChange={(cost) => set(f.id, { cost })} />
          </fieldset>
        )
      })}
      <Text id={`${id}-difference`} label={t('specs.productMerge.row.difference')} hint={t('specs.productMerge.row.differenceHint')} fault={shown('difference')} value={form.difference} busy={busy} long onChange={(difference) => setForm({ ...form, difference })} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Several rows become the first of them. */
export function JoinDialog({ client, params, rows, onClose, onStale, onChanged }: RowsProps & { rows: readonly ProductMergeRow[] }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSave(onStale, mergeProblem)
  return (
    <SettingsDialog
      name="merge-join"
      title={t('specs.productMerge.join.title', { count: rows.length, formatted: formatNumber(rows.length) })}
      description={<p>{t('specs.productMerge.join.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => void run(async () => onChanged(await client.call('specs.productMerges.join', { params, body: { rows: rows.map(refOf) } })))}
      actions={<Buttons busy={busy} save={t('specs.productMerge.join.save')} onClose={onClose} />}
    >
      <ul className="list-disc ps-5 text-label-sm">{rows.map((r) => <li key={r.id} className="wrap-anywhere">{r.name}</li>)}</ul>
      {rows.some((r) => r.choice || r.difference) && <p className={NOTE}>{t('specs.productMerge.join.lost')}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Features that are not the same after all get a row of their own. */
export function SplitDialog({ client, params, merge, row, onClose, onStale, onChanged }: RowsProps & { row: ProductMergeRow }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSave(onStale, mergeProblem)
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set())
  const out = row.features.filter((f) => picked.has(f.id)).map((f) => f.id)
  const off = out.length === 0 || out.length === row.features.length
  return (
    <SettingsDialog
      name="merge-split"
      title={t('specs.productMerge.split.title', { name: row.name })}
      description={<p>{t('specs.productMerge.split.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (!off) void run(async () => onChanged(await client.call('specs.productMerges.split', { params, body: { row: refOf(row), features: out } })))
      }}
      actions={<Buttons busy={busy} off={off} save={t('specs.productMerge.split.save')} onClose={onClose} />}
    >
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.productMerge.split.which')}</legend>
        {row.features.map((f, n) => (
          <label key={f.id} className="flex min-w-0 items-start gap-2 text-label-sm" data-merge-split-feature={f.side}>
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              autoFocus={n === 0}
              checked={picked.has(f.id)}
              disabled={busy}
              onChange={(event) => {
                const next = new Set(picked)
                if (event.target.checked) next.add(f.id)
                else next.delete(f.id)
                setPicked(next)
              }}
            />
            <span className="min-w-0 wrap-anywhere">{t('specs.productMerge.row.factsOf', { feature: f.title, product: nameOfSide(merge, f.side) })}</span>
          </label>
        ))}
      </fieldset>
      {out.length === row.features.length && <p className="text-label-sm text-foreground/70">{t('specs.productMerge.split.all')}</p>}
      {(row.choice || row.difference) && <p className={NOTE}>{t('specs.productMerge.join.lost')}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The choices become features of the target, and drops in the lists of the products. */
export function MakeDialog({ client, params, merge, tree, alone, onClose, onStale, onMade }: Common & { tree: ProductMergeTree; alone: boolean; onMade(answer: MergeTreeMade): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSave(onStale, mergeProblem)
  const [leave, setLeave] = useState(false)
  const { features, drops } = tree.waiting
  const open = tree.open.total
  const off = open > 0 && !leave
  return (
    <SettingsDialog
      name="merge-make"
      title={t('specs.productMerge.make.title', { name: merge.target.name })}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (!off) void run(async () => onMade(await client.call('specs.productMerges.make', { params, body: { version: merge.version, leaveOpen: open > 0 } })))
      }}
      actions={<Buttons busy={busy} off={off} save={t('specs.productMerge.make.save')} onClose={onClose} />}
    >
      <ul className="flex list-disc flex-col gap-1 ps-5 text-label-sm">
        {features > 0 && <li data-merge-make-features={features}>{t('specs.productMerge.make.features', { count: features, formatted: formatNumber(features) })}</li>}
        {features > 0 && <li>{t('specs.productMerge.make.text')}</li>}
        {drops > 0 && <li data-merge-make-drops={drops}>{t(alone ? 'specs.productMerge.make.dropsAlone' : 'specs.productMerge.make.drops', { count: drops, formatted: formatNumber(drops) })}</li>}
        {features > 0 && <li>{t('specs.productMerge.make.stays')}</li>}
      </ul>
      {open > 0 && (
        <label className={`flex min-w-0 items-start gap-2 ${NOTE}`} data-merge-leave-open="">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" autoFocus checked={leave} disabled={busy} onChange={(event) => setLeave(event.target.checked)} />
          <span className="min-w-0">{t('specs.productMerge.make.leaveOpen', { count: open, formatted: formatNumber(open) })}</span>
        </label>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
