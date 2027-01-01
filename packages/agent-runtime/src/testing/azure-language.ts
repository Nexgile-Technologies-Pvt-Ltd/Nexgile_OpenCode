/**
 * The made-up Azure AI Language (GRD-7), as strict as the documents of the real one that `company-checks/clouds/azure-language.ts` names: a request with a mistake
 * is refused as a whole, and a document with one gets a mistake of its own beside the answers for the others.
 *
 * It knows some made-up people, towns and companies, and everything that has a shape. A test writes into its text what goes wrong with a document: `<fails>`,
 * `<fails once>`, `<cut short>` (it looked at the beginning alone), `<odd>` (a kind that nobody knows).
 */
import { AZURE_CATEGORIES, ONLY_NAMED } from '../company-checks/clouds/azure-categories.ts'

type Loose = Record<string, unknown>
const objectOf = (value: unknown): Loose => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Loose) : {})

const LANGUAGES = new Set('auto af am ar as az bg bn bs ca cs cy da de el en es et eu fa fi fr ga gl gu he hi hr hu hy id it ja ka kk km kn ko ku ky lo lt lv mg mk ml mn mr ms my ne nl no or pa pl ps pt pt-BR pt-PT ro ru sk sl so sq sr sv sw ta te th tr ug uk ur uz vi zh-hans zh-hant'.split(' '))
const FINDS: ReadonlyArray<readonly [category: string, sure: number, looksLike: RegExp]> = [
  ['Person', 0.97, /\bKim Berg\b/g],
  ['Person', 0.9, /\b(?:Mia|Anna|Petra|Olivia|Jonas|Lena) (?:Keller|Weber|Klein|Schulz|Brandt|Hoffmann)\b/g],
  ['Organization', 0.9, /\bNorthwind [Ll]amps\b/g],
  ['Organization', 0.88, /\b\p{Lu}[\p{L}&-]+(?: \p{Lu}[\p{L}&-]+)? (?:GmbH|AG|Ltd|Inc)\b/gu],
  ['City', 0.52, /\bEssen\b/g],
  ['City', 0.93, /\b(?:Vienna|Wien|Berlin|Hamburg|Leeds|Madrid)\b/g],
  ['State', 0.81, /\b(?:Bavaria|Bayern|Tyrol|Tirol)\b/g],
  ['GPE', 0.96, /\b(?:Austria|Österreich|Germany|Deutschland|Spain|Spanien)\b/g],
  ['Address', 0.95, /\b\p{Lu}[\p{L}-]*(?:straße|strasse|gasse|weg) \d+[a-z]?\b/gu],
  ['Email', 0.8, /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['PhoneNumber', 0.8, /(?<![\w+])\+\d{1,3}(?:[ -]?\d{2,5}){2,4}\b/g],
  ['URL', 0.8, /\bhttps?:\/\/[^\s<>")\]]+/g],
  ['IPAddress', 1, /(?<![\d.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?!\d|\.\d)/g],
  ['InternationalBankingAccountNumber', 1, /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b/g],
  ['CreditCardNumber', 1, /(?<!\d)4\d{3}(?: ?\d{4}){3}(?!\d)/g],
  ['EUGPSCoordinates', 0.85, /(?<![\d.])-?\d{1,2}\.\d{4,6}, ?-?\d{1,3}\.\d{4,6}(?!\d)/g],
  ['AUTaxFileNumber', 0.75, /(?<=\b(?:TFN|tax file number)\W{1,4})\d{3} ?\d{3} ?\d{3}\b/gi],
  ['Age', 0.95, /\b\d{1,3}(?= (?:years old|Jahre alt))/g],
  // a day of the week is a date to it, too
  ['Date', 0.99, /\b(?:\d{1,2}\.? (?:January|February|March|April|May|June|July|August|September|October|November|December|Januar|Februar|März|Mai|Juni|Juli|Oktober|Dezember)(?: \d{4})?|\d{4}-\d\d-\d\d|Monday|Friday|Montag|Freitag)\b/g],
  ['Gambling', 0.9, /<odd>/g],
]

/** How it counts: in what a reader takes for one sign, unless the request says otherwise. */
const SIGNS = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const lengthOf = (text: string): number => [...SIGNS.segment(text)].length
const COUNT: Readonly<Record<string, (text: string) => number>> = { TextElements_v8: lengthOf, UnicodeCodePoint: (text) => [...text].length, Utf16CodeUnit: (text) => text.length }

const PARAMETERS = ['confidenceScoreThreshold', 'disableEntityValidation', 'domain', 'entitySynonyms', 'excludePiiCategories', 'loggingOptOut', 'modelVersion', 'piiCategories', 'redactionPolicies', 'stringIndexType', 'valueExclusionPolicy']
const unknownIn = (body: Loose, at: string, names: readonly string[]): string[] => Object.keys(body).filter((name) => !names.includes(name)).map((name) => `${at}${name}: is not known`)

export function madeUpLanguage() {
  const failedOnce = new Set<string>()
  const mistake = (id: unknown, code: string, inner: string, message: string) => ({ id, error: { code, message, innererror: { code: inner, message } } })

  return (query: URLSearchParams, body: Loose): { faults: string[]; texts: string[]; answer(): unknown } => {
    const parameters = objectOf(body.parameters)
    const input = objectOf(body.analysisInput)
    const documents = Array.isArray(input.documents) ? input.documents.map(objectOf) : []
    const named = Array.isArray(parameters.piiCategories) ? parameters.piiCategories.map(String) : ['Default']
    const wants = (category: string): boolean => category === 'Gambling' || named.includes('All') || named.includes(category) || (named.includes('Default') && !ONLY_NAMED.has(category))
    const countsBy = String(parameters.stringIndexType ?? 'TextElements_v8')
    const count = COUNT[countsBy]!
    const faults = [
      ...(query.get('api-version') === '2026-05-01' ? [] : ['api-version: is not supported']), ...(body.kind === 'PiiEntityRecognition' ? [] : ['kind: is not known']),
      ...unknownIn(body, '', ['kind', 'parameters', 'analysisInput']), ...unknownIn(parameters, 'parameters.', PARAMETERS), ...unknownIn(input, 'analysisInput.', ['documents']),
      ...named.filter((name) => !AZURE_CATEGORIES.has(name)).map((name) => `parameters.piiCategories: ${name} is not known`),
      ...(Object.hasOwn(COUNT, countsBy) ? [] : ['parameters.stringIndexType: is not known']),
      ...(documents.length === 0 ? ['analysisInput.documents: is missing'] : []), ...(documents.length > 5 ? [`analysisInput.documents: has ${documents.length} of them, and at most 5 are allowed`] : []),
      ...documents.flatMap((one) => [...unknownIn(one, 'document.', ['id', 'language', 'text']), ...(typeof one.id === 'string' && one.id !== '' ? [] : ['document.id: is missing'])]),
      ...(new Set(documents.map(({ id }) => id)).size === documents.length ? [] : ['document.id: stands there twice']),
      ...(Buffer.byteLength(JSON.stringify(body)) > 1024 * 1024 ? ['the request has more than 1 MB'] : []),
    ]
    const look = ({ id, language = 'en', text }: Loose) => {
      const written = String(text ?? '')
      if (written.trim() === '') return mistake(id, 'InvalidArgument', 'InvalidDocument', 'Document text is empty.')
      if (lengthOf(written) > 5_120) return mistake(id, 'InvalidArgument', 'InvalidDocument', 'A document within the request was too large to be processed. Limit document size to: 5120 text elements.')
      if (!LANGUAGES.has(String(language))) return mistake(id, 'InvalidArgument', 'UnsupportedLanguageCode', 'Invalid language code.')
      if (written.includes('<fails>') || (written.includes('<fails once>') && !failedOnce.has(written))) {
        failedOnce.add(written)
        return mistake(id, 'InternalServerError', 'InternalServerError', 'The service could not process this document.')
      }
      const entities = FINDS.filter(([category]) => wants(category)).flatMap(([category, confidenceScore, looksLike]) =>
        [...written.matchAll(looksLike)].map(({ index, 0: found }) => ({ text: found, category, type: category, offset: count(written.slice(0, index)), length: count(found), confidenceScore })),
      )
      return { id, entities: entities.toSorted((a, b) => a.offset - b.offset), warnings: written.includes('<cut short>') ? [{ code: 'DocumentTruncated', message: 'The document was truncated.' }] : [] }
    }
    return {
      faults, texts: documents.map(({ text }) => String(text ?? '')),
      answer() {
        const all = documents.map(look)
        return { kind: 'PiiEntityRecognitionResults', results: { documents: all.filter((one) => 'entities' in one), errors: all.filter((one) => 'error' in one), modelVersion: '2026-05-01' } }
      },
    }
  }
}
