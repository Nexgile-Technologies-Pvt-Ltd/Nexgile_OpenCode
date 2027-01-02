/**
 * The dialogs of the parity page (RPL-1.2): start or change a plan, delete it, decide with a reason (and name the second
 * person of a drop), refuse a drop, choose the pairs of a feature or a rule, and name the test that proves an item.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PARITY_LIMITS, type FeatureTreeNode, type ParityChanged, type ParityItem, type ParityPlan, type SpecProject, type SpecProjectMember, type TestCaseExecution, type TestCaseSummary } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { documentsApart, projectsApart, withNames } from '../by-name'
import { AddSomebody } from '../components/AddSomebody'
import { NotRead, useChoices } from '../components/choices'
import { useLastLook } from '../components/last-look'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useEditVersion } from '../edit-version'
import { allMembers, everyPage, pageAt } from '../every-page'
import { holding } from '../feature-rules/model'
import { useRequestKey } from '../hooks/useRequestKey'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { insideParityPlan } from '../inside'
import { useVersionTimes } from '../versions/parts'
import { entityLabel, nodesInside, parityProblem, refOf, type ParityProblem } from './model'
import { ALONE, describedBy, Field, useAction } from './parts'
import { holdsWords } from '../../shell/find-words'
import { FoundMore } from '../components/FoundMore'

const AREA = `${SPECS_FIELD} min-h-24 py-2`

/** What a dialog reads once; `value` null while it is read, and with `problem` when it could not be: `again` tries once more. */
export interface Once<T> {
  value: T | null
  problem: ParityProblem | null
  again(): void
}

export function useOnce<T>(read: (() => Promise<T>) | null, key: string): Once<T> {
  const [state, setState] = useState<{ key: string; value: T | null; problem: ParityProblem | null }>({ key: '', value: null, problem: null })
  const [tries, setTries] = useState(0)
  const again = useCallback(() => {
    setState({ key: '', value: null, problem: null })
    setTries((n) => n + 1)
  }, [])
  useEffect(() => {
    if (!read) return
    let live = true
    read().then(
      (value) => live && setState({ key, value, problem: null }),
      (error) => live && setState({ key, value: null, problem: parityProblem(error) }),
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` closes over what `key` names
  }, [key, tries])
  // what an earlier key read is not this one's
  return { value: state.key === key ? state.value : null, problem: state.key === key ? state.problem : null, again }
}

/** The first of them that could not be read, with Retry. */
export function OnceNotRead({ of }: { of: ReadonlyArray<Once<unknown>> }) {
  const failed = of.find((one) => one.problem !== null)
  return failed ? <SpecsProblemNotice problem={failed.problem} onRetry={failed.again} /> : null
}

/** What a choice offers: null while it is read. One that could not be read no longer says that it is on its way. */
export const offered = <T,>({ value, problem }: Once<readonly T[]>): readonly T[] | null => value ?? (problem ? [] : null)

/** The features of a side as options, each below its folder by its indent; it can take the focus while they are read. */
export function FolderSelect({ id, nodes, value, onChange, disabled, whole, wholeLabel, fault }: { id: string; nodes: readonly FeatureTreeNode[] | null; value: string; onChange(id: string): void; disabled: boolean; whole: boolean; wholeLabel?: string; fault?: string | null }) {
  const { t } = useTranslation()
  const titles = documentsApart(nodes ?? [])
  return (
    <select id={id} className={SPECS_FIELD} value={value} disabled={disabled} aria-busy={nodes === null} onChange={(event) => onChange(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, false, Boolean(fault))}>
      {whole ? <option value="">{wholeLabel ?? t('specs.parity.form.wholeProject')}</option> : <option value="">{nodes === null ? t('specs.parity.form.reading') : t('specs.parity.form.chooseFolder')}</option>}
      {(nodes ?? []).map((n) => <option key={n.id} value={n.id}>{`${'\u2003'.repeat(n.level - 1)}${titles.get(n.id)}`}</option>)}
    </select>
  )
}

/** A plan as its form sends it. */
const planFields = ({ name, old, new: now }: ParityPlan) => ({ name, oldFolderId: old.folder?.id ?? null, newFolderId: now.folder?.id ?? null })

export function PlanDialog({ orgId, project, client, plan, onClose, onSaved }: { orgId: string; project: { id: string; name: string }; client: SpecsClient; plan?: ParityPlan; onClose(): void; onSaved(plan: ParityPlan): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useAction()
  const keyFor = useRequestKey()
  // what the person changed is told from the plan as it was when the dialog opened
  const [opened] = useState(plan)
  const versionOf = useEditVersion(plan, planFields)
  const [touched, setTouched] = useState(false)
  const [name, setName] = useState(plan?.name ?? '')
  const [oldProject, setOldProject] = useState(plan ? (plan.old.project?.id ?? '') : '')
  const [oldFolder, setOldFolder] = useState(plan?.old.folder?.id ?? '')
  const [newFolder, setNewFolder] = useState(plan?.new.folder?.id ?? '')
  const projects = useOnce<SpecProject[]>(plan ? null : () => everyPage((cursor) => client.call('specs.projects.list', { params: { orgId }, query: pageAt(cursor) })), 'projects')
  const treeOf = (projectId: string) => async () => (await client.call('specs.features.tree', { params: { orgId, projectId } })).items
  const here = useOnce<readonly FeatureTreeNode[]>(treeOf(project.id), `new:${project.id}`)
  const there = useOnce<readonly FeatureTreeNode[]>(oldProject && oldProject !== project.id ? treeOf(oldProject) : null, `old:${oldProject}`)
  const same = oldProject === project.id
  const oldNodes = offered(same ? here : there)
  // a folder that is gone since cannot be chosen again; it stays until another one is
  const mayFolders = !plan || plan.old.mayRead
  const text = name.trim()
  const faults = {
    name: text === '' ? t('specs.parity.form.nameMissing') : text.length > PARITY_LIMITS.nameChars ? t('specs.parity.form.nameTooLong', { max: PARITY_LIMITS.nameChars }) : null,
    old: oldProject === '' && !plan ? t('specs.parity.form.oldMissing') : null,
    oldFolder: same && oldFolder === '' ? t('specs.parity.form.folderMissing') : null,
    newFolder: same && newFolder === '' ? t('specs.parity.form.folderMissing') : null,
  }
  const first = (['name', 'old', 'oldFolder', 'newFolder'] as const).find((f) => faults[f] !== null)
  const shown = touched ? faults : { name: null, old: null, oldFolder: null, newFolder: null }

  async function save(): Promise<ParityPlan> {
    if (!plan || !opened) {
      const body = { name: text, old: { projectId: oldProject, folderId: oldFolder || null }, new: { folderId: newFolder || null } }
      return client.call('specs.parity.create', { params: { orgId, projectId: project.id }, body }, { idempotencyKey: keyFor(body) })
    }
    const changed = {
      ...(text !== opened.name ? { name: text } : {}),
      ...(mayFolders && oldFolder !== (opened.old.folder?.id ?? '') ? { oldFolderId: oldFolder || null } : {}),
      ...(mayFolders && newFolder !== (opened.new.folder?.id ?? '') ? { newFolderId: newFolder || null } : {}),
    }
    if (Object.keys(changed).length === 0) return plan
    return client.call('specs.parity.update', { params: { orgId, projectId: project.id, planId: plan.id }, body: { version: versionOf(opened, plan, changed), ...changed } })
  }

  return (
    <SettingsDialog
      name="parity-plan"
      title={t(plan ? 'specs.parity.form.changeTitle' : 'specs.parity.form.title')}
      description={<p>{t(plan ? 'specs.parity.form.changeIntro' : 'specs.parity.form.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (first) return document.getElementById(`${id}-${first}`)?.focus()
        void run(async () => onSaved(await save()))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-parity-save="">{busy ? t('specs.parity.form.saving') : t(plan ? 'specs.parity.form.save' : 'specs.parity.form.start')}</PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-name`} label={t('specs.parity.form.name')} hint={t('specs.parity.form.nameHint')} fault={shown.name}>
        <input id={`${id}-name`} type="text" autoFocus className={SPECS_FIELD} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} aria-invalid={shown.name ? true : undefined} aria-describedby={describedBy(`${id}-name`, true, shown.name !== null)} data-parity-name="" />
      </Field>
      {!plan && (
        <Field id={`${id}-old`} label={t('specs.parity.form.old')} hint={t('specs.parity.form.oldHint')} fault={shown.old}>
          <select
            id={`${id}-old`}
            className={SPECS_FIELD}
            value={oldProject}
            disabled={busy}
            aria-busy={offered(projects) === null}
            onChange={(event) => {
              setOldProject(event.target.value)
              setOldFolder('')
            }}
            aria-invalid={shown.old ? true : undefined}
            aria-describedby={describedBy(`${id}-old`, true, shown.old !== null)}
            data-parity-old=""
          >
            <option value="">{offered(projects) === null ? t('specs.parity.form.reading') : t('specs.parity.form.chooseProject')}</option>
            {withNames(projects.value ?? [], projectsApart(projects.value ?? [])).map((p) => <option key={p.id} value={p.id}>{p.id === project.id ? t('specs.parity.form.thisProject', { name: p.name }) : p.name}</option>)}
          </select>
        </Field>
      )}
      {mayFolders && oldProject !== '' && (
        <Field id={`${id}-oldFolder`} label={t('specs.parity.form.oldFolder')} fault={shown.oldFolder}>
          <FolderSelect id={`${id}-oldFolder`} nodes={oldNodes} value={oldFolder} onChange={setOldFolder} disabled={busy} whole={!same} fault={shown.oldFolder} />
        </Field>
      )}
      {mayFolders && (
        <Field id={`${id}-newFolder`} label={t('specs.parity.form.newFolder')} fault={shown.newFolder}>
          <FolderSelect id={`${id}-newFolder`} nodes={offered(here)} value={newFolder} onChange={setNewFolder} disabled={busy} whole={!same} fault={shown.newFolder} />
        </Field>
      )}
      <OnceNotRead of={[projects, here, there]} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function DeletePlanDialog({ orgId, projectId, client, plan, onClose, onDeleted }: { orgId: string; projectId: string; client: SpecsClient; plan: ParityPlan; onClose(): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useAction()
  const params = { orgId, projectId, planId: plan.id }
  const { seen, look, since } = useLastLook(plan, () => client.call('specs.parity.get', { params }), insideParityPlan)
  return (
    <SettingsDialog
      name="parity-delete"
      title={t('specs.parity.delete.title', { name: plan.name })}
      description={<p>{t('specs.parity.delete.intro', { count: seen.features.kept + seen.features.changed + seen.features.dropped })}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          await look()
          await unlessGone(client.call('specs.parity.delete', { params }))
          onDeleted()
        })
      }
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-parity-delete-confirm="">{busy ? t('specs.parity.delete.busy') : t('specs.parity.delete.confirm')}</DangerButton>
        </>
      }
    >
      {since}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export type DecideKind = 'changed' | 'dropped' | 'refuse'
const DECIDE_KEYS = {
  changed: { title: 'specs.parity.decide.changedTitle', many: 'specs.parity.decide.changedTitleMany', intro: 'specs.parity.decide.changedIntro', confirm: 'specs.parity.decide.changedConfirm' },
  dropped: { title: 'specs.parity.decide.droppedTitle', many: 'specs.parity.decide.droppedTitleMany', intro: 'specs.parity.decide.droppedIntro', confirm: 'specs.parity.decide.droppedConfirm' },
  refuse: { title: 'specs.parity.decide.refuseTitle', many: 'specs.parity.decide.refuseTitleMany', intro: 'specs.parity.decide.refuseIntro', confirm: 'specs.parity.decide.refuseConfirm' },
} as const

/** Changed, dropped, or a second person's no: each with its reason, for one item or for all that are ticked. In a personal space nobody is asked to agree. */
export function ReasonDialog({ orgId, projectId, planId, client, kind, items, me, personal = false, agrees, membersHref, reason: given = '', onClose, onDone }: { orgId: string; projectId: string; planId: string; client: SpecsClient; kind: DecideKind; items: readonly ParityItem[]; me: string | null; personal?: boolean; /** Who beside the person can agree to a drop. */ agrees?: ParityPlan['othersAgree']; membersHref?: string | null; reason?: string; onClose(): void; onDone(answer: ParityChanged): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useAction()
  const [reason, setReason] = useState(given)
  const [second, setSecond] = useState('')
  const [touched, setTouched] = useState(false)
  const isDrop = kind === 'dropped' && !personal
  const asksSecond = isDrop && agrees !== 'nobody'
  /** No other owner or admin is there: the drop waits for whom the person chooses, and for nobody else. */
  const mustName = asksSecond && agrees === 'named'
  const members = useChoices<SpecProjectMember>('people', useMemo(() => (asksSecond ? () => allMembers(client, { orgId, projectId }) : null), [asksSecond, client, orgId, projectId]))
  const text = reason.trim()
  const fault = text === '' ? t('specs.parity.decide.reasonMissing') : text.length > PARITY_LIMITS.reasonChars ? t('specs.parity.decide.reasonTooLong', { max: formatNumber(PARITY_LIMITS.reasonChars) }) : null
  const secondFault = mustName && second === '' ? t('specs.parity.decide.secondMissing') : null
  const keys = DECIDE_KEYS[kind]
  const first = items[0]!
  return (
    <SettingsDialog
      name={`parity-${kind}`}
      title={items.length === 1 ? t(keys.title, { name: entityLabel(first.old ?? first.new[0]!) }) : t(keys.many, { count: items.length })}
      description={<p>{t(keys.intro)}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return document.getElementById(`${id}-reason`)?.focus()
        if (secondFault) return document.getElementById(`${id}-second`)?.focus()
        const params = { orgId, projectId, planId }
        void run(async () =>
          onDone(
            kind === 'refuse'
              ? await client.call('specs.parity.second', { params, body: { items: items.map(refOf), agree: false, reason: text } })
              : await client.call('specs.parity.decide', { params, body: { items: items.map(refOf), decision: kind, reason: text, ...(second ? { secondId: second } : {}) } }),
          ),
        )
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-parity-reason-confirm="">{busy ? t('specs.parity.form.saving') : t(keys.confirm)}</PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-reason`} label={t('specs.parity.decide.reason')} fault={touched ? fault : null}>
        <textarea id={`${id}-reason`} rows={4} autoFocus className={AREA} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} aria-invalid={touched && fault ? true : undefined} aria-describedby={describedBy(`${id}-reason`, false, touched && fault !== null)} data-parity-reason="" />
      </Field>
      {asksSecond && (
        <Field id={`${id}-second`} label={t('specs.parity.decide.second')} hint={t(mustName ? 'specs.parity.decide.secondOnlyYou' : 'specs.parity.decide.secondHint')} fault={touched ? secondFault : null}>
          <select id={`${id}-second`} className={SPECS_FIELD} value={second} disabled={busy} onChange={(event) => setSecond(event.target.value)} aria-invalid={touched && secondFault ? true : undefined} aria-describedby={describedBy(`${id}-second`, true, touched && secondFault !== null)} data-parity-second="">
            <option value="">{t(mustName ? 'specs.parity.decide.chooseSecond' : 'specs.parity.decide.anyAdmin')}</option>
            {(members.items ?? []).filter((m) => m.userId !== me && !m.accountDeleted).map((m) => <option key={m.userId} value={m.userId}>{m.displayName ?? t('specs.members.unnamed')}</option>)}
          </select>
        </Field>
      )}
      <NotRead choices={members} />
      {isDrop && agrees === 'nobody' && <p className={ALONE} data-parity-nobody-agrees="">{t('specs.parity.decide.nobodyAgrees')}<AddSomebody href={membersHref} /></p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

interface Choice {
  id: string
  name: string
  text: string | null
  indent: number
}

/**
 * The features of the new side that stand for an old one, or the rules that stand for an old rule: those of the features
 * its own feature is paired with, and of any other feature the person adds to the list.
 */
export function PairDialog({ orgId, projectId, client, plan, item, onClose, onDone }: { orgId: string; projectId: string; client: SpecsClient; plan: ParityPlan; item: ParityItem; onClose(): void; onDone(answer: ParityChanged): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useAction()
  const rule = item.level === 'rule'
  const idIn = (e: ParityItem['new'][number]) => (rule ? e.ruleId : e.featureId)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(item.new.flatMap((e) => (e.gone === null && idIn(e) ? [idIn(e)!] : []))))
  const [q, setQ] = useState('')
  const [added, setAdded] = useState<readonly string[]>([])
  const side = useOnce<{ nodes: readonly FeatureTreeNode[]; paired: readonly string[] }>(async () => {
    const [tree, parent] = await Promise.all([
      client.call('specs.features.tree', { params: { orgId, projectId } }),
      rule && item.parentId ? client.call('specs.parity.item', { params: { orgId, projectId, planId: plan.id, itemId: item.parentId } }) : null,
    ])
    const nodes = nodesInside(tree.items, plan.new.folder)
    const near = new Set([...(parent?.new ?? []), ...(parent?.proposal?.with ?? []), ...item.new].flatMap((e) => (e.featureId ? [e.featureId] : [])))
    return { nodes, paired: nodes.filter((n) => near.has(n.id)).map((n) => n.id) }
  }, `side:${item.id}`)
  const from = side.value ? side.value.nodes.filter((n) => side.value!.paired.includes(n.id) || added.includes(n.id)) : []
  const ruleLists = useOnce<Choice[]>(
    rule && side.value
      ? async () => {
          const lists = await Promise.all(from.map(async (f) => ({ f, rules: (await client.call('specs.featureRules.list', { params: { orgId, documentId: f.id } })).items })))
          return lists.flatMap(({ f, rules }) => holding(rules).filter((r) => r.inText).map((r) => ({ id: r.id, name: r.ref ? `${f.title}: ${r.ref}` : f.title, text: r.text, indent: 0 })))
        }
      : null,
    `rules:${item.id}:${from.map((f) => f.id).join(',')}:${side.value ? 1 : 0}`,
  )
  // while another feature's rules are read, those before stay
  const [kept, setKept] = useState<Choice[] | null>(null)
  useEffect(() => {
    if (ruleLists.value) setKept(ruleLists.value)
  }, [ruleLists.value])
  const list = rule ? (ruleLists.value ?? kept) : (side.value?.nodes.map((n) => ({ id: n.id, name: n.title, text: null, indent: n.level - 1 })) ?? null)
  const choices = { value: list, problem: side.problem ?? ruleLists.problem }
  const shown = (list ?? []).filter((c) => chosen.has(c.id) || holdsWords(q, c.name, c.text ?? ''))
  const others = rule && side.value ? side.value.nodes.filter((n) => !from.includes(n)) : []
  const titles = documentsApart(side.value?.nodes ?? [])
  const tooMany = chosen.size > PARITY_LIMITS.pairsPerItem
  const label = entityLabel(item.old!)
  return (
    <SettingsDialog
      name="parity-pair"
      title={t('specs.parity.pair.title', { name: label })}
      description={<p>{t(rule ? 'specs.parity.pair.ruleIntro' : 'specs.parity.pair.intro')}</p>}
      busy={busy}
      wide="lg"
      onClose={onClose}
      onSubmit={() => {
        if (tooMany || choices.value === null) return
        void run(async () => onDone(await client.call('specs.parity.pair', { params: { orgId, projectId, planId: plan.id, itemId: item.id }, body: { version: item.version, with: [...chosen] } })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || tooMany || choices.value === null} aria-disabled={busy || tooMany || choices.value === null} data-parity-pair-save="">{busy ? t('specs.parity.form.saving') : t('specs.parity.pair.save', { count: chosen.size })}</PrimaryButton>
        </>
      }
    >
      {rule && item.old!.text && <blockquote className="border-l-2 border-border pl-3 text-label-sm wrap-anywhere">{item.old!.text}</blockquote>}
      {choices.value === null && choices.problem === null && <SkeletonRows rows={4} label={t('specs.parity.form.reading')} />}
      {rule && others.length > 0 && (
        <Field id={`${id}-more`} label={t('specs.parity.pair.moreRules')}>
          <select id={`${id}-more`} className={SPECS_FIELD} value="" disabled={busy} onChange={(event) => setAdded((now) => [...now, event.target.value])} data-parity-pair-feature="">
            <option value="">{t('specs.parity.pair.chooseFeature')}</option>
            {others.map((n) => <option key={n.id} value={n.id}>{`${'\u2003'.repeat(n.level - 1)}${titles.get(n.id)}`}</option>)}
          </select>
        </Field>
      )}
      {choices.value !== null && choices.value.length === 0 && <p className="text-label-sm text-foreground/70" data-parity-pair-none="">{t(rule ? 'specs.parity.pair.noRules' : 'specs.parity.pair.noFeatures')}</p>}
      {choices.value !== null && choices.value.length > 0 && (
        <>
          <Field id={`${id}-q`} label={t('specs.parity.pair.search')}>
            <input id={`${id}-q`} type="search" autoFocus className={SPECS_FIELD} value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-parity-pair-search="" />
          </Field>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="mb-1 text-label-sm font-medium">{t(rule ? 'specs.parity.pair.rules' : 'specs.parity.pair.features')}</legend>
            {shown.map((c) => (
              <label key={c.id} className="flex min-w-0 items-start gap-2 rounded px-1 py-1 text-label-sm hover:bg-foreground/5" style={{ marginInlineStart: `${Math.min(c.indent, 4)}rem` }} data-parity-choice={c.id}>
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0"
                  checked={chosen.has(c.id)}
                  disabled={busy}
                  onChange={(event) =>
                    setChosen((now) => {
                      const next = new Set(now)
                      if (event.target.checked) next.add(c.id)
                      else next.delete(c.id)
                      return next
                    })
                  }
                />
                <span className="min-w-0 wrap-anywhere"><span className={c.text === null ? '' : 'font-mono text-foreground/70'} {...nameProps(c.name, 200)} />{c.text !== null && <> {c.text}</>}</span>
              </label>
            ))}
            {shown.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.parity.pair.noMatch', { words: q.trim() })}</p>}
          </fieldset>
        </>
      )}
      {tooMany && <p role="alert" className="text-label-sm text-destructive">{t('specs.parity.pair.tooMany', { max: PARITY_LIMITS.pairsPerItem })}</p>}
      <OnceNotRead of={[side, ruleLists]} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The test case that proves an item, and the run in which it passed on each of the two systems. */
export function ProofDialog({ orgId, projectId, client, planId, item, onClose, onDone }: { orgId: string; projectId: string; client: SpecsClient; planId: string; item: ParityItem; onClose(): void; onDone(answer: ParityChanged): void }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const id = useId()
  const { busy, problem, run } = useAction()
  const [q, setQ] = useState('')
  const [asked, setAsked] = useState('')
  const [testCase, setTestCase] = useState(item.proof.testCase?.id ?? '')
  const [old, setOld] = useState(item.proof.old?.executionId ?? '')
  const [now, setNow] = useState(item.proof.new?.executionId ?? '')
  useEffect(() => {
    const timer = setTimeout(() => setAsked(q.trim()), 300)
    return () => clearTimeout(timer)
  }, [q])
  const cases = useOnce<{ items: readonly TestCaseSummary[]; nextCursor: string | null }>(() => client.call('specs.testCases.list', { params: { orgId, projectId }, query: { limit: 50, groupBy: 'none', ...(asked ? { q: asked } : {}) } }), `cases:${asked}`)
  const runs = useOnce<readonly TestCaseExecution[]>(testCase ? () => everyPage((cursor) => client.call('specs.testCases.executions', { params: { orgId, caseId: testCase }, query: pageAt(cursor, 50) })) : null, `runs:${testCase}`)
  const passed = (runs.value ?? []).filter((x) => x.result === 'pass')
  const known = item.proof.testCase
  const listed = (cases.value?.items ?? []).filter((c) => c.id !== known?.id)
  // RUL-8: a run that says which system it tests is offered on that side; one that does not say, on both
  const of = (which: 'old' | 'new') => passed.filter((x) => x.runSystem === null || (x.runSystem === 'new') === (which === 'new'))
  const side = (which: 'old' | 'new', value: string, set: (id: string) => void) => (
    <Field id={`${id}-${which}`} label={t(which === 'old' ? 'specs.parity.proof.old' : 'specs.parity.proof.new')}>
      <select id={`${id}-${which}`} className={SPECS_FIELD} value={value} disabled={busy} aria-busy={runs.value === null} onChange={(event) => set(event.target.value)} data-parity-proof={which}>
        <option value="">{runs.value === null ? t('specs.parity.form.reading') : of(which).length === 0 ? t('specs.parity.proof.noneYet') : t('specs.parity.proof.notNamed')}</option>
        {of(which).map((x) => <option key={x.id} value={x.id}>{x.finishedAt ? t('specs.parity.proof.run', { name: x.runName, time: dateTime(x.finishedAt) }) : x.runName}</option>)}
      </select>
    </Field>
  )
  return (
    <SettingsDialog
      name="parity-proof"
      title={t('specs.parity.proof.title', { name: entityLabel(item.old!) })}
      description={<p>{t('specs.parity.proof.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() =>
        void run(async () =>
          onDone(await client.call('specs.parity.prove', { params: { orgId, projectId, planId, itemId: item.id }, body: { version: item.version, testCaseId: testCase || null, ...(testCase ? { oldExecutionId: old || null, newExecutionId: now || null } : {}) } })),
        )
      }
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-parity-proof-save="">{busy ? t('specs.parity.form.saving') : t('specs.parity.form.save')}</PrimaryButton>
        </>
      }
    >
      <Field id={`${id}-q`} label={t('specs.parity.proof.search')}>
        <input id={`${id}-q`} type="search" className={SPECS_FIELD} value={q} maxLength={200} onChange={(event) => setQ(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-parity-proof-search="" />
      </Field>
      <Field id={`${id}-case`} label={t('specs.parity.proof.testCase')}>
        <select
          id={`${id}-case`}
          className={SPECS_FIELD}
          value={testCase}
          disabled={busy}
          onChange={(event) => {
            setTestCase(event.target.value)
            setOld('')
            setNow('')
          }}
          data-parity-proof-case=""
        >
          <option value="">{t('specs.parity.proof.noCase')}</option>
          {known && <option value={known.id}>{`${known.key} ${known.title}`}</option>}
          {listed.map((c) => <option key={c.id} value={c.id}>{`${c.key} ${c.title}`}</option>)}
          {testCase !== '' && testCase !== known?.id && !listed.some((c) => c.id === testCase) && <option value={testCase}>{t('specs.parity.proof.chosen')}</option>}
        </select>
        <FoundMore count={cases.value?.nextCursor ? cases.value.items.length : null} />
      </Field>
      {testCase !== '' && side('old', old, setOld)}
      {testCase !== '' && side('new', now, setNow)}
      <OnceNotRead of={[cases, runs]} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
