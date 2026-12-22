/** The routes of an OpenAPI file (DSI-1), as its checks, its reading view and its comparison name them. */

/** The methods an OpenAPI path can have, in the order they are shown (`query` since 3.2). */
export const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'query'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** A path without the names of its parameters: `/orders/{id}` and `/orders/{orderId}` are one route. */
export function pathTemplate(path: string): string {
  return path.replace(/\{[^{}]*\}/g, '{}');
}
