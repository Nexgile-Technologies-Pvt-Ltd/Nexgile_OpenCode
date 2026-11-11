/**
 * Client-side transport entry point: everything a renderer or a sandboxed
 * preload needs, without the WebSocket server (server.ts), which pulls in Node
 * modules. The main window's preload is sandboxed (issue #9) and imports from
 * here (`@nexgile/server-core/transport/client`), not from the full barrel.
 */
export * from './client.ts'
export * from './codec.ts'
export * from './capabilities.ts'
export * from './browser-capability.ts'
export type * from './types.ts'
