/**
 * @nexgile/platform-client: typed client of apps/platform-api.
 *
 * PLT-01 provides the route definitions (`define.ts`), the error shape and codes (`errors.ts`) and the health routes;
 * PLT-13 builds the typed client and the full schema set on them.
 */
export * from './define.ts'
export * from './errors.ts'
export * from './routes.ts'
export * from './schemas/health.ts'
