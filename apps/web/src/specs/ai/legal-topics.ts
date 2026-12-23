/**
 * What the law asks about a feature that uses AI, as topics with a link to the official text (DSI-7). Only that: which of them
 * apply to a product, and what follows from it, is for somebody who knows the law. Each page was opened on 2026-12-23.
 */
export interface LegalTopic {
  id: 'told' | 'oversight' | 'accuracy' | 'automated' | 'regulation'
  url: string
}

export const LEGAL_TOPICS: readonly LegalTopic[] = [
  { id: 'told', url: 'https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50' },
  { id: 'oversight', url: 'https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-14' },
  { id: 'accuracy', url: 'https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-15' },
  { id: 'automated', url: 'https://www.legislation.gov.uk/eur/2016/679/article/22/adopted' },
  { id: 'regulation', url: 'https://eur-lex.europa.eu/eli/reg/2024/1689/oj/eng' },
]

/** The words of a topic and the name of its source. */
export const LEGAL_KEYS: Readonly<Record<LegalTopic['id'], readonly [topic: string, source: string]>> = {
  told: ['specs.ai.legal.told', 'specs.ai.legal.toldSource'],
  oversight: ['specs.ai.legal.oversight', 'specs.ai.legal.oversightSource'],
  accuracy: ['specs.ai.legal.accuracy', 'specs.ai.legal.accuracySource'],
  automated: ['specs.ai.legal.automated', 'specs.ai.legal.automatedSource'],
  regulation: ['specs.ai.legal.regulation', 'specs.ai.legal.regulationSource'],
}
