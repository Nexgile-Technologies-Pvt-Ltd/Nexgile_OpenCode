/**
 * @nexgile/platform-client: the route table and typed client of apps/platform-api (browser-safe).
 *
 * - `ROUTES`, `RouteId` and the route definitions (`defineRoute`, `RouteDef`, PLT-01), with the route rules;
 * - `createPlatformClient`, `PlatformApiError`, `paginate`;
 * - the common schemas (`Id`, `Timestamp`, `Slug`, `Email`, `Locale`, `PageQuery`, `Page`);
 * - `workspaceRpcUrl` and `GATEWAY_CLOSE_CODES` of the runner gateway (PLT-08).
 * The runner's internal API lives in the `@nexgile/platform-client/internal` subpath.
 */
export * from './client.ts'
export * from './define.ts'
export * from './errors.ts'
export * from './gateway.ts'
export * from './pagination.ts'
export * from './route-rules.ts'
export * from './routes.ts'
export * from './schemas/auth.ts'
export * from './schemas/common.ts'
export * from './schemas/health.ts'
export * from './schemas/me.ts'
