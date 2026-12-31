/** For the tests of the Console about classes of information (GRD-3): areas where only a case officer sees what is PROTECTED, and only a model on a machine of the company reads it. */

/** One for the card of a run, one for lower classes, one for starts and files, one for two people at once, one for documents of a base, one with a class for everything, one without such rules, and one for the buttons. */
export const CLASS_AREAS = ['citadel', 'redoubt', 'rampart', 'barbican', 'sallyport', 'casemate', 'palisade', 'keep'] as const
export const CLASS_PARTS = ['files', 'knowledge', 'models', 'organization_rules', 'runs']

const RULES = {
  scheme: 'pspf',
  rules: [
    { from: 'official-sensitive', systems: ['ledgerly', 'mail', 'studio'] },
    { from: 'protected', models: { connections: ['own-au'], labels: ['australia'] }, systems: [], roles: ['case-officer'] },
  ],
}
export const classSettings = (area: string): string =>
  area === 'palisade' ? '' : `    content: ${JSON.stringify({ classes: [area === 'casemate' ? { ...RULES, unmarked: 'official' } : RULES] })}\n`
/** The page only names it: nothing is asked of a model there. */
export const CLASS_CONNECTION = "    own-au: { kind: openai-compatible, address: 'http://127.0.0.1:9/v1', key: none, labels: [australia] }\n"
