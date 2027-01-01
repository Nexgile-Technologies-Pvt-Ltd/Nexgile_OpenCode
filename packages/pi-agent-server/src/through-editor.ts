/**
 * A file that the person may have open in the editor that the chat is used from (CLI-3, shared `agent/editor/files.ts`): that editor makes the change,
 * and nobody writes behind its back. Where it does not, the tool writes as always.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** Asks the editor to write for the call that runs now; false: it did not. */
export const editorWrites = new AsyncLocalStorage<((path: string, text: string) => Promise<boolean>) | undefined>();

export const isWrittenByEditor = async (path: string, text: string): Promise<boolean> => await editorWrites.getStore()?.(path, text) ?? false;
