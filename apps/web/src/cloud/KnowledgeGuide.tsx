/** The link to the guide for administrators about wiki, code, data, look back and memory (#2301, docs/cloud/knowledge.md), at the part that the page is about. */
import { useTranslation } from 'react-i18next'
import { guidePath } from '../guides/guides'
import { GUIDE_LINK } from './looks'

/** The headings of the guide, as its addresses have them. */
export const KNOWLEDGE_PARTS = {
  wiki: 'the-wiki-of-a-repository',
  code: 'questions-about-code-without-a-workspace',
  databases: 'databases-that-a-chat-can-ask',
  answers: 'answers-about-data-and-kept-pages',
  lookBack: 'looking-back-at-a-chat',
} as const

export function KnowledgeGuide({ part }: { part: keyof typeof KNOWLEDGE_PARTS }) {
  const { t } = useTranslation()
  return (
    <p>
      <a href={`${guidePath('knowledge')}#${KNOWLEDGE_PARTS[part]}`} target="_blank" rel="noreferrer noopener" className={GUIDE_LINK} data-knowledge-guide={part}>{t('web.knowledge.guide')}</a>
    </p>
  )
}
