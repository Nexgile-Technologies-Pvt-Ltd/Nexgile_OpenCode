/**
 * RPL-8, `/o/:orgSlug/specs/:projectKey/merge`: two or three products become this project: what each of them does, side by
 * side, and what the new product takes, builds or leaves out. One merge is shown at a time (`?merge=`). The page is under the
 * Features tab, whose features the choices make (docs/specs/merge-products.md).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitMerge, Plus } from 'lucide-react'
import type { ProductMerge, ProductMergeList, SpecProjectDetail } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import type { ParityProblem } from '../parity/model'
import { featuresPath } from '../paths'
import { StartDialog } from './dialogs'
import { MergeView } from './MergeView'
import { mergeProblem, mergeSearch, readMergeQuery } from './model'

function Merges({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const search = useShellSearch()
  const query = useMemo(() => readMergeQuery(search), [search])
  const [data, setData] = useState<ProductMergeList | null>(null)
  const [problem, setProblem] = useState<ParityProblem | null>(null)
  const [starting, setStarting] = useState(false)
  const [seq, setSeq] = useState(0)
  const round = useRef(0)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.productMerges.list', { params: { orgId: org.orgId, projectId: project.id } })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(mergeProblem(error))
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  useProjectEvents(org.orgId, project.id, () => {
    void read()
    setSeq((n) => n + 1)
  })

  const merges = data?.items ?? []
  const named = query.merge ? merges.find((m) => m.id === query.merge) : undefined
  const merge = named ?? merges[0]
  const gone = query.merge !== null && !named
  const open = (id: string | null, isGone = false) => leadOn(`${window.location.pathname}${mergeSearch({ merge: id })}`, { isGone })
  const put = (saved: ProductMerge) => {
    // a read that started before this answer is older than it
    round.current += 1
    const item = { id: saved.id, name: saved.name, sides: saved.sides.map((s) => s.name), rows: saved.counts.rows, open: saved.counts.open }
    setData((now) => now && { ...now, items: now.items.some((m) => m.id === saved.id) ? now.items.map((m) => (m.id === saved.id ? item : m)) : [item, ...now.items] })
  }
  const start = data?.enabled && data.mayCreate

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.productMerge.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.productMerge.intro')}</p>
      {!data && !problem && <SkeletonRows rows={4} label={t('specs.parity.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read()} />}
      {data && gone && (
        <div className="flex flex-col items-start gap-2" data-merge-gone="">
          <p className="text-label-sm">{t('specs.productMerge.gone')}</p>
          {merge && <SecondaryButton onClick={() => open(null, true)}>{t('specs.productMerge.openOther', { name: merge.name })}</SecondaryButton>}
        </div>
      )}
      {data && merges.length === 0 && (
        <ProjectEmpty icon={GitMerge} data-merge-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t('specs.productMerge.empty')}</p>
          {start ? <PrimaryButton className="gap-2" onClick={() => setStarting(true)} data-merge-start=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.start.open')}</PrimaryButton> : <p className="text-label-sm">{t(data.enabled ? 'specs.productMerge.start.who' : 'specs.productMerge.off')}</p>}
        </ProjectEmpty>
      )}
      {data && merge && !gone && (
        <>
          {(merges.length > 1 || start) && (
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
              {merges.length > 1 ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor="merge-one" className="text-label-sm font-medium">{t('specs.productMerge.which')}</label>
                  <select id="merge-one" className={`${SPECS_FIELD} max-w-full`} value={merge.id} onChange={(event) => open(event.target.value)} data-merge-merges={merges.length}>
                    {merges.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </div>
              ) : <span />}
              {start && <SecondaryButton className="gap-2" onClick={() => setStarting(true)} data-merge-start=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.productMerge.start.another')}</SecondaryButton>}
            </div>
          )}
          <MergeView
            key={merge.id}
            org={org}
            project={project}
            client={client}
            mergeId={merge.id}
            enabled={data.enabled}
            query={query}
            seq={seq}
            onMerge={put}
            onDeleted={() => {
              round.current += 1
              setData({ ...data, items: merges.filter((m) => m.id !== merge.id) })
              open(null, true)
              void read()
            }}
          />
        </>
      )}
      {starting && (
        <StartDialog
          orgId={org.orgId}
          project={project}
          client={client}
          onClose={() => setStarting(false)}
          onStarted={(saved) => {
            setStarting(false)
            put(saved)
            open(saved.id)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function MergePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Merges key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
