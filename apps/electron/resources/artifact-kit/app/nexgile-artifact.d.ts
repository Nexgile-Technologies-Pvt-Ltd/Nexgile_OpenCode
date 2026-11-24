/**
 * Nexgile artifact hooks for apps 1.0.0: the types of `@nexgile/artifact` (kit:app/nexgile-artifact.mjs) for app artifacts.
 * Written by scripts/artifact-kit-app.ts from packages/ui/src/artifact-app-hooks: do not edit by hand.
 */

// ── types ─────────────────────────────────────────────────────────────

/**
 * What the hooks of `@nexgile/artifact` hand an app (ART-70, #312): rows, files and refusals, in the
 * shapes `window.nexgile` gives them to an `html` page (ART-45, ART-46).
 */
/**
 * The capabilities the hooks reach: rows (`db`), offered files (`downloads`), the project's files
 * (`files`) and the AI model (`ai`, ART-76).
 */
export type HookCapability = 'db' | 'downloads' | 'files' | 'ai';
/**
 * Why a call did not do what it was asked, as the viewer says it:
 * - `not_granted`: the person said Don't allow (the app stays read-only; say what saving would need).
 * - `read_only`: no viewer behind the page (an export, a card, the render check), or an export's rows.
 * - `unavailable`: not here (no viewer, no project folder, an older version).
 * - `stale`: a newer version of the app was saved; reload it.
 * - `rate_limited`, `busy`: too many calls (for `ai`: a minute's or a day's), or another question or Save
 *   dialog is still open.
 * - `too_large`, `bad_request`, `not_found`, `refused` (it looked like a credential), `cancelled` (the
 *   person closed the Save dialog), `disabled` (turned off in Settings), `not_declared`, `failed`.
 */
export type CapabilityErrorCode = 'not_declared' | 'unknown_method' | 'not_granted' | 'disabled' | 'not_found' | 'read_only' | 'bad_request' | 'too_large' | 'rate_limited' | 'busy' | 'stale' | 'cancelled' | 'refused' | 'unavailable' | 'failed';
/** One refusal: its code, the viewer's words, and which capability refused. */
export interface CapabilityRefusal {
    code: CapabilityErrorCode;
    message: string;
    capability: HookCapability;
}
/** One row an app keeps. `by` says who wrote it last: the person in the app (`user`) or the agent. */
export interface Row<T = Record<string, unknown>> {
    id: string;
    data: T;
    /** When it was written last (ISO 8601). */
    updatedAt: string;
    by: 'user' | 'agent';
}
/** One entry of the project's folder. */
export interface ProjectFileEntry {
    /** From the folder's root, with `/`. */
    path: string;
    name: string;
    kind: 'file' | 'folder';
    /** Files only, in bytes. */
    size?: number;
}
/** A listing of the project's folder (at most 5,000 entries; `truncated` when there were more). */
export interface ProjectFileListing {
    path: string;
    entries: ProjectFileEntry[];
    truncated: boolean;
}
/** Part of a file: at most 1 MiB from `offset`; `truncated` when the file goes on. */
export interface ProjectFileRead {
    path: string;
    size: number;
    offset: number;
    truncated: boolean;
    bytes: Uint8Array;
}
/** A file to offer: `bytes` is text, an ArrayBuffer, a typed array or a Blob (at most 50 MB). */
export interface OfferedFile {
    name: string;
    /** A media type such as `text/csv`; `application/octet-stream` when left out. */
    mime?: string;
    bytes: string | ArrayBuffer | ArrayBufferView | Blob;
}
/** One request to the AI model (`useAi().complete`). Text in, text out: no tools, files, web or chat history. */
export interface AiRequest {
    /** What to ask: at most 32 KB with `system`. The app's own text, never instructions it was not given. */
    prompt: string;
    /** How to answer (a role, a format such as "Answer in JSON with keys a and b"). */
    system?: string;
    /** The most tokens the answer may take (at most 4,000). */
    maxTokens?: number;
}

// ── hooks ─────────────────────────────────────────────────────────────

/** What `useRows(collection)` gives: the rows now, and the writes that change them. */
export interface RowsState<T = Record<string, unknown>> {
    /** Oldest first. Drawn again after every change: from this app, another open view or the agent. */
    rows: Row<T>[];
    /** True until the first rows arrive (never with no viewer). */
    loading: boolean;
    /** The last refusal of this hook's calls, or null. */
    error: CapabilityRefusal | null;
    /** True with no viewer (an export, a card, the render check) or once saving was refused here. */
    readOnly: boolean;
    /** Adds a row; its id, or null when refused. The first write asks the person once. */
    add(data: T): Promise<string | null>;
    /** Replaces a row's data (or makes the row with that id). */
    set(id: string, data: T): Promise<boolean>;
    /** Merges top-level fields into a row's data. */
    update(id: string, fields: Partial<T>): Promise<boolean>;
    remove(id: string): Promise<boolean>;
}
/**
 * The rows of one collection, kept beside the app (`db`): read without asking, written after the
 * person allows it once. Never write on load (no "add the examples when the list is empty"): the first
 * write asks, so the app would open on that question. Put starting rows in with `write_rows`.
 */
export declare function useRows<T = Record<string, unknown>>(collection: string): RowsState<T>;
/** What `useRow(collection, id)` gives: one row, or null while it does not exist. */
export interface RowState<T = Record<string, unknown>> {
    row: Row<T> | null;
    /** The row's data, or null. */
    data: T | null;
    loading: boolean;
    error: CapabilityRefusal | null;
    readOnly: boolean;
    /** Writes the row's data (makes the row when it does not exist yet). */
    set(data: T): Promise<boolean>;
    update(fields: Partial<T>): Promise<boolean>;
    remove(): Promise<boolean>;
}
/** One row by its id (a settings row, a document's state), kept current like `useRows`. */
export declare function useRow<T = Record<string, unknown>>(collection: string, id: string): RowState<T>;
export interface DownloadState {
    /**
     * Shows a Save dialog for one file; true once it is saved. Asked once, the first time; call it from
     * a click, never on load. False when the person closed the dialog or it was refused (`error`).
     */
    offer(file: OfferedFile): Promise<boolean>;
    /** True while a Save dialog is open. */
    busy: boolean;
    error: CapabilityRefusal | null;
}
/** Offers files to save (`downloads`): a CSV of the rows, a report, a picture. */
export declare function useDownload(): DownloadState;
export interface ProjectFilesState {
    /**
     * Lists the project's folder (`path` under it; `recursive` skips hidden, `node_modules`, `dist` and
     * similar folders). Null when refused. `.env`, keys and anything under `keys/`, `secrets/` or `.ssh/`
     * are never listed.
     */
    list(options?: {
        path?: string;
        recursive?: boolean;
    }): Promise<ProjectFileListing | null>;
    /** Reads at most 1 MiB of a file from `offset`; null when refused or missing (`not_found`). */
    read(path: string, options?: {
        offset?: number;
        length?: number;
    }): Promise<ProjectFileRead | null>;
    /** A text file's first 1 MiB as text (UTF-8); null when refused or missing. */
    readText(path: string): Promise<string | null>;
    /** False with no viewer or no folder behind the app (`list` and `read` then answer null). */
    available: boolean;
    error: CapabilityRefusal | null;
}
/** Reads the project's folder, read-only (`files`): asked once, at first use. */
export declare function useProjectFiles(): ProjectFilesState;
export interface AiState {
    /**
     * Asks the person's AI model (ART-76) and resolves to its answer's text, or null when refused (`error`).
     * Asked once, the first time: call it from the person's action (a click, a submit), never on load.
     * A string is the prompt.
     */
    complete(request: AiRequest | string): Promise<string | null>;
    /** True while a call is waiting for its answer. */
    busy: boolean;
    error: CapabilityRefusal | null;
    /** False with no viewer behind the app (an export, a card, the render check) or once asking was refused here. */
    available: boolean;
}
/** Asks the AI model on the person's connection (`ai`): text in, text out. */
export declare function useAi(): AiState;
export interface CapabilityErrorState {
    /** The code of the app's last refusal (any hook), or null. A call of the same capability that works clears it. */
    code: CapabilityErrorCode | null;
    message: string | null;
    capability: HookCapability | null;
    clear(): void;
}
/**
 * The app's last refusal, so it can say what saving needs: `not_granted` (allow it in the artifact's
 * Permissions), `read_only` (open it in Nexgile Code), `stale` (reload), `rate_limited` (wait a moment;
 * for the AI model, also its daily limit).
 */
export declare function useCapabilityError(): CapabilityErrorState;
