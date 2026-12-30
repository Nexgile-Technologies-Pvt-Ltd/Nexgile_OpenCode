/** The strings a made file adds to the documents (SGN-3), from en.json like the emails' (its one language today). */
import type { RequirementSource, RequirementSourceKind, SpecApprovals } from '@nexgile/platform-client'
import { emailTranslator } from '../../notifications/email/templates/layout.ts'
import { kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { DETECT_MAX_CHARS, detectLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'
import type { DocFileWords } from '../../doc-files/content.ts'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export const translator = (): Translate => emailTranslator() as Translate

export function fileWords(t: Translate): DocFileWords {
  return {
    contents: t('specs.docFiles.file.contents'),
    prototype: t('specs.docFiles.file.prototype'),
    video: t('specs.docFiles.file.video'),
    diagram: t('specs.docFiles.file.diagram'),
    pictureMissing: t('specs.docFiles.file.pictureMissing', { name: '{{name}}' }),
    picture: t('specs.docFiles.file.picture'),
    taskOptional: t('specs.docFiles.file.taskOptional'),
    taskDoing: t('specs.docFiles.file.taskDoing'),
    taskQueued: t('specs.docFiles.file.taskQueued'),
    component: t('specs.designDocs.blocks.kind.component'),
    model: t('specs.designDocs.blocks.kind.model'),
    integrationName: t('specs.designDocs.blocks.kind.integration'),
    responsibility: t('specs.designDocs.blocks.responsibility'),
    interfaces: t('specs.designDocs.blocks.interfaces'),
    dependsOn: t('specs.designDocs.blocks.dependsOn'),
    owner: t('specs.designDocs.blocks.owner'),
    title: t('specs.designDocs.blocks.title'),
    partOf: t('specs.designDocs.blocks.partOf'),
    concludedFrom: t('specs.designDocs.blocks.concludedFrom'),
    code: t('specs.designDocs.blocks.code'),
    part: t('specs.designDocs.blocks.partKind.label'),
    parts: {
      person: t('specs.designDocs.blocks.partKind.person'),
      application: t('specs.designDocs.blocks.partKind.application'),
      service: t('specs.designDocs.blocks.partKind.service'),
      job: t('specs.designDocs.blocks.partKind.job'),
      store: t('specs.designDocs.blocks.partKind.store'),
      outside: t('specs.designDocs.blocks.partKind.outside'),
      piece: t('specs.designDocs.blocks.partKind.piece'),
    },
    integration: {
      purpose: t('specs.designDocs.integration.purpose'),
      owner: t('specs.designDocs.integration.owner'),
      contact: t('specs.designDocs.integration.contact'),
      contract: t('specs.designDocs.integration.contract'),
      signIn: t('specs.designDocs.integration.signIn'),
      testSystem: t('specs.designDocs.integration.testSystem'),
      testData: t('specs.designDocs.integration.testData'),
      limits: t('specs.designDocs.integration.limits'),
      personalData: t('specs.designDocs.integration.personalData'),
      whenSlow: t('specs.designDocs.integration.whenSlow'),
      whenWrong: t('specs.designDocs.integration.whenWrong'),
      whenDown: t('specs.designDocs.integration.whenDown'),
      costs: t('specs.designDocs.integration.costs'),
      contractEnd: t('specs.designDocs.integration.contractEnd'),
      found: t('specs.designDocs.integration.found'),
    },
    page: t('specs.docFiles.file.page', { page: '{{page}}', pages: '{{pages}}' }),
    comments: t('specs.docFiles.file.comments'),
    suggestions: t('specs.docFiles.file.suggestions'),
    suggestionAdded: t('specs.docFiles.file.suggestionAdded'),
    suggestionGone: t('specs.docFiles.file.suggestionGone'),
  }
}

type Phase = SpecApprovals['history']['approvals'][number]['phase']

export const phaseWord = (phase: Phase, t: Translate): string =>
  ({
    requirements: t('specs.docFiles.file.phase.requirements'),
    bugfix: t('specs.docFiles.file.phase.bugfix'),
    design: t('specs.docFiles.file.phase.design'),
    tasks: t('specs.docFiles.file.phase.tasks'),
  })[phase]

/**
 * Who approved. A guest reads as one, with the name they signed with, also when their account is gone (SGN-2); a deputy
 * with whom they stood in for: "Dana for Kim" (SGN-8).
 */
export function approverWord(a: Pick<SpecApprovals['history']['approvals'][number], 'userId' | 'displayName' | 'guest' | 'standingInFor'>, t: Translate): string {
  const someone = t('specs.comments.someone')
  if (a.guest) return t('specs.guests.nameWithMark', { name: a.displayName ?? someone, domain: a.guest.domain })
  // a signature keeps the name it was signed with, without the account too (SGN-11)
  const name = a.displayName ?? (a.userId === null ? t('specs.comments.deletedUser') : someone)
  return a.standingInFor ? t('specs.deputies.nameFor', { name, person: a.standingInFor.displayName ?? someone }) : name
}

export const sourceKindWord = (kind: RequirementSourceKind, t: Translate): string =>
  ({
    knowledge: t('specs.docFiles.file.sourceKind.knowledge'),
    web: t('specs.docFiles.file.sourceKind.web'),
    attachment: t('specs.docFiles.file.sourceKind.attachment'),
    work_item: t('specs.docFiles.file.sourceKind.workItem'),
    comment: t('specs.docFiles.file.sourceKind.comment'),
    statement: t('specs.docFiles.file.sourceKind.statement'),
    code: t('specs.docFiles.file.sourceKind.code'),
    conclusion: t('specs.docFiles.file.sourceKind.conclusion'),
    open_point: t('specs.docFiles.file.sourceKind.openPoint'),
    frame: t('specs.docFiles.file.sourceKind.frame'),
    change: t('specs.docFiles.file.sourceKind.change'),
    config_row: t('specs.docFiles.file.sourceKind.configRow'),
    ticket: t('specs.docFiles.file.sourceKind.ticket'),
    measurement: t('specs.docFiles.file.sourceKind.measurement'),
    shared: t('specs.docFiles.file.sourceKind.shared'),
    observation: t('specs.docFiles.file.sourceKind.observation'),
  })[kind]
/** The same of one source: a point that somebody settled is not an open one any more. */
export const sourceWord = ({ kind, point }: Pick<RequirementSource, 'kind' | 'point'>, t: Translate): string =>
  kind === 'open_point' && point && point.state !== 'open' && point.state !== 'proposed' ? t('specs.docFiles.file.sourceKind.pointSettled') : sourceKindWord(kind, t)

/** Word spells and hyphenates by region, so a language needs one. */
const TAGS: Record<TextLanguage, string> = { en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', nl: 'nl-NL', pt: 'pt-PT', ja: 'ja-JP', zh: 'zh-CN', ko: 'ko-KR', th: 'th-TH' }

/** The language a text is in, as a tag (BCP 47); English where the text does not say. */
export function languageTag(text: string): string {
  const found = detectLanguage(text)
  if (found) return TAGS[found]
  const start = text.slice(0, DETECT_MAX_CHARS)
  const share = (letters: RegExp) => (start.match(letters)?.length ?? 0) / Math.max(1, start.match(/\p{L}/gu)?.length ?? 0)
  return share(/\p{Script=Arabic}/gu) > 0.33 ? 'ar-SA' : share(/\p{Script=Hebrew}/gu) > 0.33 ? 'he-IL' : 'en-US'
}

/** How much of a requirement a list at the end of a file has: its words stand in the text. */
export const NAMED_CHARS = 160

/** A place of a document in a list: a requirement begins with its number, as it stands in the text. */
export function namedPlace(anchor: string, text: string, max = Number.POSITIVE_INFINITY): string {
  const short = text.length > max ? `${text.slice(0, text.lastIndexOf(' ', max) > max / 2 ? text.lastIndexOf(' ', max) : max).trimEnd()} …` : text
  return kindOfAnchorId(anchor) === 'heading' ? short : `${writtenAnchorId(anchor).id} ${short}`
}
