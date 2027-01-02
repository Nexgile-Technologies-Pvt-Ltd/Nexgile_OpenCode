/**
 * The names of the app's own servers. The rules trust `mcp__session__…` as what the app itself does, so no source may be called so: its
 * tools would run as the app's own, without a question.
 */
import { TOOL_SCRIPT_SERVER } from '../agent/tool-script/names.ts';
import { proxyToolName } from './proxy-tool-name.ts';

const OWN: ReadonlySet<string> = new Set(['session', TOOL_SCRIPT_SERVER]);

/** Whether the tools of a server of this name would be taken for the app's own. `session__x` and `session.` are read as `session` too. */
export const isNameOfOwnServer = (slug: string): boolean => OWN.has(proxyToolName(slug, 'x').toLowerCase().split('__')[1] ?? '');

export const ownServerNameRefusal = (slug: string): string => `A source cannot be called "${slug}": tools of this name belong to the app. Give its folder and its slug another name.`;
