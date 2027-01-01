/** The services of other companies that can read the pages of an area (BLD-4), as their vendors call them. The Runtime knows them by a name of its own. */
export const PAGE_SERVICE_TITLES: Readonly<Record<string, string>> = {
  'amazon-textract': 'Amazon Textract',
  'azure-document-intelligence': 'Azure Document Intelligence',
  'google-document-ai': 'Google Document AI',
}
export const pageServiceTitle = (kind: string): string => (Object.hasOwn(PAGE_SERVICE_TITLES, kind) ? PAGE_SERVICE_TITLES[kind]! : kind)
