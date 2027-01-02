/**
 * DPH-7: a project from before a feature had one page has pairs: a feature, and a second page with the same name that holds its requirements.
 * A card says how many, on Requirements and on Features, and opens what would go where (`PairsDialog.tsx`); nothing is joined before somebody
 * says so there. After that it says that it can be taken back, until somebody closes it: then the menu of the page still has it.
 *
 * Behind `specs.full_depth`, for people who may edit the pages of the whole project. For everybody else nothing is read.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Combine } from 'lucide-react'
import type { FeaturePairs, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { AlertCard, type AlertCardProps } from '../components/AlertCard'
import type { OwnInBar } from '../components/FrameBar'
import { useClosedAlert } from '../editor/closed-alerts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows, seesLess } from '../permissions'
import type { T } from '../product-docs/facts'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { PairsDialog, type Way } from './PairsDialog'

export interface FeaturePairsInput {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** Something was joined or taken back: the page around it reads its list again. */
  onChanged(): void
}

export interface FeaturePairsParts {
  /** The card and the dialog. */
  notice: ReactNode
  /** For the menu of the page. */
  entry: NonNullable<OwnInBar['entries']>[number]
}

export function useFeaturePairs({ org, project, client, onChanged }: FeaturePairsInput): FeaturePairsParts {
  const { t } = useTranslation()
  const { orgId, slug: orgSlug } = org
  const isOn = useSetFlag('specs.full_depth', orgId) && projectAllows(project, 'document.edit') && !seesLess(project)
  const read = useCallback(async (): Promise<FeaturePairs | null> => (isOn ? client.call('specs.featurePairs.list', { params: { orgId, projectId: project.id } }) : null), [client, isOn, orgId, project.id])
  const { state, reload } = useQuietRead(read, orgId, isOn ? project.id : null)
  const [isOpen, setOpen] = useState(false)
  const list = state.status === 'ready' ? state.value : null
  const [isClosed, close] = useClosedAlert(cardKey(project.id, list))
  const card = list && !isClosed && pairsCard(list, { open: () => setOpen(true), close }, t)
  return {
    notice: (
      <>
        {isOn && state.status === 'loading' && <div data-answer-waits="" />}
        {card && <div data-pairs-card={list.total > 0 ? 'pairs' : 'joined'}><AlertCard {...card} /></div>}
        {isOpen && list && (
          <PairsDialog
            orgSlug={orgSlug}
            projectKey={project.key}
            list={list}
            act={(way, id) => actOnPair(client, { orgId, projectId: project.id }, list, way, id)}
            reload={async () => {
              await reload(true)
              onChanged()
            }}
            onClose={() => setOpen(false)}
          />
        )}
      </>
    ),
    entry: list !== null && list.total + list.joinedTotal > 0 && { id: 'featurePairs', label: t('specs.onePage.pairs.title'), icon: Combine, data: { 'data-pairs-entry': '' }, onSelect: () => setOpen(true) },
  }
}

/** Joins the pair of this spec, or takes this join back. */
async function actOnPair(client: SpecsClient, params: { orgId: string; projectId: string }, list: FeaturePairs, way: Way, id: string): Promise<unknown> {
  if (way === 'back') return client.call('specs.featurePairs.takeBack', { params, body: { joinId: id } })
  const pair = list.pairs.find((one) => one.specId === id)
  return pair && client.call('specs.featurePairs.join', { params, body: { featureId: pair.featureId, specId: id } })
}

/**
 * The same for one feature, from its own page: `open` reads what would go where, and shows it. `problem`: why that could not be read.
 */
export function useOnePair({ org, project, client, featureId }: Pick<FeaturePairsInput, 'org' | 'project' | 'client'> & { featureId: string }): { open(): Promise<void>; dialog: ReactNode; problem: SpecsProblem | null } {
  const params = { orgId: org.orgId, projectId: project.id }
  const [list, setList] = useState<FeaturePairs | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const read = async () => {
    const all = await client.call('specs.featurePairs.list', { params })
    const [pairs, joined] = [all.pairs.filter((one) => one.featureId === featureId), all.joined.filter((one) => one.featureId === featureId)]
    setList({ pairs, total: pairs.length, joined, joinedTotal: joined.length })
  }
  return {
    problem,
    async open() {
      setProblem(null)
      await read().catch((error: unknown) => setProblem(specsProblem(error)))
    },
    // a list that cannot be read again after something was joined stays as it was: the page itself says what is so now
    dialog: list && <PairsDialog orgSlug={org.slug} projectKey={project.key} list={list} act={(way, id) => actOnPair(client, params, list, way, id)} reload={() => read().catch(() => {})} onClose={() => setList(null)} />,
  }
}

/** Closed for what it says: another pair, or something that was joined after that, is a new card. */
export const cardKey = (projectId: string, list: FeaturePairs | null): string =>
  `feature-pairs ${projectId} ${!list ? '' : list.total > 0 ? list.total : (list.joined[0]?.joinId ?? '')}`

export function pairsCard(list: FeaturePairs, { open, close }: { open(): void; close(): void }, t: T): AlertCardProps | null {
  if (list.total > 0) {
    return {
      kind: 'info',
      title: t('specs.onePage.pairs.card.title', { count: list.total, formatted: formatNumber(list.total) }),
      text: t('specs.onePage.pairs.card.text', { count: list.total }),
      main: { label: t('specs.onePage.pairs.card.open'), onPress: open, data: { 'data-pairs-open': '' } },
      quiet: { label: t('specs.frame.alert.notNow'), onPress: close },
    }
  }
  if (list.joined.length === 0) return null
  const first = list.joined.reduce((until, one) => (one.until < until ? one.until : until), list.joined[0]!.until)
  return {
    kind: 'done',
    title: t('specs.onePage.pairs.card.joinedTitle', { count: list.joinedTotal, formatted: formatNumber(list.joinedTotal) }),
    text: t('specs.onePage.pairs.card.joinedText', { date: formatDate(first) }),
    main: { label: t('specs.onePage.pairs.card.show'), onPress: open, data: { 'data-pairs-open': '' } },
    quiet: { label: t('common.ok'), onPress: close },
  }
}
