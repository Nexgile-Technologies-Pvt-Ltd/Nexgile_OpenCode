/**
 * createPlatformClient: the client (`client.ts`) of every route of platform-api. It is a module of its own because it
 * brings the schemas of all routes with it: the web app's first page makes its client with `createClient` and the few
 * routes it needs instead (WEB-12's budget of the shell's JavaScript).
 */
import { createClient, type PlatformClient, type PlatformClientOptions } from './client.ts'
import type { RouteTable } from './define.ts'
import { ROUTES, type Routes } from './routes.ts'

export function createPlatformClient<T extends RouteTable = Routes>(options: PlatformClientOptions<T>): PlatformClient<T> {
  return createClient<T>({ ...options, routes: options.routes ?? (ROUTES as unknown as T) })
}
