/**
 * Where the parts of a contract begin in its text (DSI-1), for a reader that takes the file in pages: an agent finds one
 * route of a file of 2 MB without reading the rest.
 */

import { HTTP_METHODS } from './routes.ts';
import { field, objectOf, readContract, type JsonObject } from './source.ts';

export interface ContractPlace {
  name: string;
  /** The characters of the file before it. */
  offset: number;
}

export interface ContractPlaces {
  /** `GET /refunds/{id}` of an OpenAPI file, then the channels of an AsyncAPI file; each list in the order of the file. */
  routes: ContractPlace[];
  /** What `components` holds, by kind: `schemas`, `responses`, `messages`, … */
  components: { kind: string; places: ContractPlace[] }[];
}

export function contractPlaces(text: string): ContractPlaces {
  const source = readContract(text);
  /** The start of the line of `parent[key]`; of its key where something else stands before it on that line. */
  const placeAt = (parent: JsonObject, key: string, name = key): ContractPlace[] => {
    const at = source.keyOffsetAt(parent, key);
    if (at === null) return [];
    const line = text.lastIndexOf('\n', at - 1) + 1;
    return [{ name, offset: text.slice(line, at).trim() === '' ? line : at }];
  };
  const placesIn = (parent: JsonObject | null) => (parent ? Object.keys(parent).flatMap((key) => placeAt(parent, key)) : []);

  const { root } = source;
  const paths = objectOf(field(root, 'paths'));
  const routes = Object.keys(paths ?? {}).flatMap((path) => {
    const item = objectOf(field(paths, path));
    const methods = item ? HTTP_METHODS.filter((method) => Object.hasOwn(item, method)) : [];
    // a path that is written elsewhere (`$ref`) has none here
    if (methods.length === 0) return placeAt(paths!, path);
    return methods.flatMap((method) => placeAt(item!, method, `${method.toUpperCase()} ${path}`)).sort((a, b) => a.offset - b.offset);
  });
  const components = objectOf(field(root, 'components'));
  return {
    routes: [...routes, ...placesIn(objectOf(field(root, 'channels')))],
    components: Object.keys(components ?? {}).flatMap((kind) => {
      const places = placesIn(objectOf(field(components, kind)));
      return places.length > 0 ? [{ kind, places }] : [];
    }),
  };
}
