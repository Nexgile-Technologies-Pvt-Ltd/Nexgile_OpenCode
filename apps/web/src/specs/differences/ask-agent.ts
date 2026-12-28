/**
 * DFT-3: **Ask about it** opens the agent on a new chat with the question filled in: what each side says and where, and that a person
 * decides. Nothing is sent, and no answer is chosen by asking.
 */
import type { Difference, DifferencePlace } from '@nexgile/platform-client'
import { documentLabel, referenceKey } from '../agent/chat/references'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { placeWords } from './model'

type T = (key: string, values?: Record<string, unknown>) => string

/** One line for each side, with its own words. */
export function questionAbout(d: Pick<Difference, 'number' | 'question' | 'places'>, t: T): string {
  const line = (place: DifferencePlace): string => {
    const side = t(`specs.differences.sides.${place.kind}`)
    if (!place.readable) return t('specs.differences.agent.hidden', { side })
    const at = place.code ? `${place.code.path}:${place.code.lineFrom}` : placeWords(place)
    if (place.gone) return t('specs.differences.agent.gone', { side, at })
    return place.says === null ? t('specs.differences.agent.silent', { side, at }) : t('specs.differences.agent.says', { side, at, says: place.value ?? place.says.trim() })
  }
  return [t('specs.differences.agent.request', { number: d.number, question: d.question }), ...d.places.map((p) => `- ${line(p)}`), t('specs.differences.agent.decide')].join('\n')
}

export async function askAboutDifference({ org, project, difference: d, from, t }: { org: { orgId: string }; project: { id: string }; difference: Difference; from: Element | null; t: T }): Promise<void> {
  const document = d.places.find((p) => p.document && !p.gone)?.document
  const ref = document && { kind: 'document' as const, id: document.id }
  await openChatWithSkill({
    orgId: org.orgId,
    projectId: project.id,
    request: questionAbout(d, t),
    source: null,
    reference: ref ? { key: referenceKey(ref), ref, kind: 'document', label: documentLabel({ title: document!.title, specTitle: document!.specTitle }) } : null,
    from,
  })
}
