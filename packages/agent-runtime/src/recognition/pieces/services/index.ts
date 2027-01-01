/** The services of other companies that read everything on a page (BLD-4, docs/agents/files.md). */
export { readerByService, type ServiceReaderParts, SIDE_FOR_SERVICES } from './by-service.ts'
export { findsOf, PAGE_EXTRAS, PAGE_SERVICE_NAMES, PAGE_SERVICES, type PageExtra, type PageServiceField, type PageServiceKind, pageServiceKind, type PageServiceName } from './kinds.ts'
export { tryPageService } from './trial.ts'
export { asMachine, keyPlaceOf, type PageKeyLies, pageServiceSchema, type PageServiceSettings, priceOfPage } from './settings.ts'
