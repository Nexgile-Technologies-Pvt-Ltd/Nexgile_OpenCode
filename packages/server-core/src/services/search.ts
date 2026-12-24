/**
 * Session Content Search Service
 *
 * Uses ripgrep to search session content (JSONL files).
 * Returns matches with session IDs and context snippets.
 */

import { spawn, ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { StringDecoder } from 'string_decoder';
import type { StoredMessage } from '@nexgile/core/types';
import { resolveBackendHostTooling } from '@nexgile/shared/agent/backend';
import { createScopedLogger, CONSOLE_LOGGER, type PlatformServices, type Logger } from '../runtime/platform';

/**
 * Thrown when the search service cannot run (e.g. ripgrep binary not found).
 * Clients should catch this and show an "unavailable" state instead of "0 results".
 */
export class SearchUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'SearchUnavailableError';
  }
}

/**
 * The search each caller has running, stopped when the same caller searches again (they typed on). One per
 * caller: several people share a cloud workspace's server, and one of them typing must not empty another's results.
 */
const runningSearches = new Map<string, ChildProcess>();
const ONLY_CALLER = '';

/** Lines read per chat: enough to find it and to tell a chat about the query from one that names it once */
const MAX_LINES_PER_SESSION = 25;

// Module-level platform ref — set once during init via setSearchPlatform()
let _platform: PlatformServices | null = null;

// Scoped loggers — upgraded from console fallback when setSearchPlatform() is called
let handlerLog: Logger = createScopedLogger(CONSOLE_LOGGER, 'handler');
let searchLog: Logger = createScopedLogger(CONSOLE_LOGGER, 'search');

export function setSearchPlatform(platform: PlatformServices): void {
  _platform = platform;
  handlerLog = createScopedLogger(platform.logger, 'handler');
  searchLog = createScopedLogger(platform.logger, 'search');
}

/**
 * Search result for a single match
 */
export interface SearchMatch {
  /** Session ID (extracted from file path) */
  sessionId: string;
  /** Line number in the JSONL file */
  lineNumber: number;
  /** The matched text snippet with context */
  snippet: string;
  /** The raw matched text (without context) */
  matchText: string;
}

/**
 * Aggregated search results for a session
 */
export interface SessionSearchResult {
  sessionId: string;
  /** Number of matches found in this session */
  matchCount: number;
  /** First few matches with context */
  matches: SearchMatch[];
}

/**
 * Options for session search
 */
export interface SearchOptions {
  /** Maximum time to wait for search (ms). Default: 5000 */
  timeout?: number;
  /** Maximum matches per session. Default: 3 */
  maxMatchesPerSession?: number;
  /** Maximum total sessions to return. Default: 50 */
  maxSessions?: number;
  /** Case insensitive search. Default: true */
  ignoreCase?: boolean;
  /** Search ID for correlating logs across stages */
  searchId?: string;
  /** Who searches: a new search stops the one the same caller still has running. Default: one caller */
  callerId?: string;
}

/**
 * Get the path to the ripgrep binary.
 * Path discovery is delegated to backend runtime tooling resolvers.
 */
function getRipgrepPath(): string | undefined {
  if (!_platform) throw new Error('setSearchPlatform() must be called before search');
  const { ripgrepPath } = resolveBackendHostTooling({
    hostRuntime: {
      appRootPath: _platform.appRootPath,
      resourcesPath: _platform.resourcesPath,
      isPackaged: _platform.isPackaged,
    },
  });
  return ripgrepPath;
}

/**
 * Escape special regex characters in a string
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The ripgrep pattern for a line that may be a message with `query` in its words: the query as the file spells
 * it (JSON escapes quotes and backslashes), inside the "content" string, on a line of a person's or the
 * assistant's message. Other lines (tool results are huge) never reach this process.
 */
function messagePattern(query: string): string {
  const words = escapeRegex(JSON.stringify(query).slice(1, -1));
  const content = `"content":"(?:[^"\\\\]|\\\\.)*?${words}`;
  const type = '"type":"(?:user|assistant)"';
  // The position of "type" varies: messageToStored() spreads the message before it adds the field
  return `${content}.*${type}|${type}.*${content}`;
}

function stopSearch(search: ChildProcess): void {
  // SIGTERM doesn't exist on Windows
  if (process.platform === 'win32') search.kill();
  else search.kill('SIGTERM');
}

/** The message's words, when it is one the chat shows: not a step's remark, nor a message only the model gets. */
function shownContent(rawLine: string): string | null {
  const message = JSON.parse(rawLine) as Partial<StoredMessage>;
  if (message.type !== 'user' && message.type !== 'assistant') return null;
  if (message.isIntermediate || message.hidden || typeof message.content !== 'string') return null;
  return message.content;
}

/** Where `query` stands in `content`, whatever its case */
function findOccurrences(content: string, query: string, ignoreCase: boolean): number[] {
  const text = ignoreCase ? content.toLowerCase() : content;
  const words = ignoreCase ? query.toLowerCase() : query;
  const positions: number[] = [];
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + words.length)) positions.push(at);
  return positions;
}

/** One line of the message around the match */
function snippetAround(content: string, position: number, maxLength = 150): string {
  const start = Math.max(0, position - Math.floor(maxLength / 2));
  const end = Math.min(content.length, start + maxLength);
  const snippet = content.slice(start, end).replace(/\s+/g, ' ');
  return `${start > 0 ? '...' : ''}${snippet}${end < content.length ? '...' : ''}`;
}

/**
 * Search the words of the messages people see in their chats, using ripgrep.
 *
 * @param query - Search query (plain text)
 * @param sessionsDir - Path to the sessions directory
 * @param options - Search options
 * @returns Promise resolving to array of session search results
 */
export async function searchSessions(
  query: string,
  sessionsDir: string,
  options: SearchOptions = {}
): Promise<SessionSearchResult[]> {
  const {
    timeout = 5000,
    maxMatchesPerSession = 3,
    maxSessions = 50,
    ignoreCase = true,
    searchId = Date.now().toString(36),
    callerId = ONLY_CALLER,
  } = options;

  if (!query.trim()) {
    return [];
  }

  const startTime = Date.now();
  // Never the query itself: a log is read by others than the person who searched
  searchLog.info('ripgrep:start', { searchId, queryLength: query.length });

  const rgPath = getRipgrepPath();
  handlerLog.debug('[search] Ripgrep path:', rgPath);
  if (!rgPath || !existsSync(rgPath)) {
    handlerLog.error('[search] ripgrep binary not found:', rgPath);
    throw new SearchUnavailableError(`ripgrep binary not found: ${rgPath ?? 'undefined'}`);
  }

  handlerLog.debug('[search] Sessions directory:', sessionsDir);
  if (!existsSync(sessionsDir)) {
    handlerLog.warn('[search] Sessions directory not found:', sessionsDir);
    return [];
  }

  return new Promise((resolve) => {
    const results = new Map<string, SessionSearchResult>();
    let buffer = '';
    // A chunk may end inside a character of several bytes
    const decoder = new StringDecoder('utf8');

    // Build ripgrep arguments
    const args = [
      '--json',           // JSON output format (NDJSON)
      '--max-count', String(MAX_LINES_PER_SESSION),
      '-g', '**/session.jsonl', // Only search session.jsonl files
    ];

    if (ignoreCase) {
      args.push('-i');
    }

    args.push('-e', messagePattern(query));
    args.push(sessionsDir);

    // The same caller typed on: their previous search is no longer wanted
    const previous = runningSearches.get(callerId);
    if (previous) stopSearch(previous);

    const rg = spawn(rgPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    });
    runningSearches.set(callerId, rg);

    // Set up timeout
    const timeoutHandle = setTimeout(() => {
      stopSearch(rg);
      handlerLog.warn('[search] Search timed out after', timeout, 'ms');
    }, timeout);

    rg.stdout.on('data', (chunk: Buffer) => {
      buffer += decoder.write(chunk);

      // Process complete lines
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // Keep incomplete line in buffer

      for (const line of lines) {
        if (!line.trim()) continue;

        try {
          const result = JSON.parse(line);

          // We only care about 'match' type results
          if (result.type !== 'match') continue;

          const data = result.data;
          const filePath = data.path?.text;
          if (!filePath) continue;

          // Extract session ID from path: .../sessions/{sessionId}/session.jsonl
          const pathParts = filePath.split(/[/\\]/);
          const jsonlIndex = pathParts.findIndex((p: string) => p === 'session.jsonl');
          if (jsonlIndex < 1) continue;

          const sessionId = pathParts[jsonlIndex - 1];
          if (!sessionId) continue;

          // Skip header line (line 1)
          const lineNumber = data.line_number;
          if (lineNumber === 1) continue;

          const content = shownContent(data.lines?.text || '');
          if (content === null) continue;
          const positions = findOccurrences(content, query, ignoreCase);
          if (positions.length === 0) continue;

          // Get or create session result
          let sessionResult = results.get(sessionId);
          if (!sessionResult) {
            sessionResult = {
              sessionId,
              matchCount: 0,
              matches: [],
            };
            results.set(sessionId, sessionResult);
          }

          sessionResult.matchCount += positions.length;

          // Only keep snippets for the first maxSessions; the rest are still counted
          if (results.size <= maxSessions && sessionResult.matches.length < maxMatchesPerSession) {
            const position = positions[0]!;
            sessionResult.matches.push({
              sessionId,
              lineNumber,
              snippet: snippetAround(content, position),
              matchText: content.slice(position, position + query.length),
            });
          }
        } catch (e) {
          // Skip malformed JSON lines
          handlerLog.debug('[search] Failed to parse ripgrep output:', e);
        }
      }
    });

    rg.stderr.on('data', (data: Buffer) => {
      handlerLog.warn('[search] ripgrep stderr:', data.toString());
    });

    rg.on('close', (code) => {
      clearTimeout(timeoutHandle);
      // Clear reference if this is still the current search
      if (runningSearches.get(callerId) === rg) runningSearches.delete(callerId);

      if (code !== 0 && code !== 1) {
        // Exit code 1 means no matches found (not an error)
        handlerLog.debug('[search] ripgrep exited with code:', code);
      }

      // Convert map to array, sorted by match count (descending)
      const resultArray = Array.from(results.values());
      resultArray.sort((a, b) => b.matchCount - a.matchCount);

      searchLog.info('ripgrep:complete', {
        searchId,
        durationMs: Date.now() - startTime,
        totalSessions: results.size,
        returnedSessions: Math.min(resultArray.length, maxSessions),
      });

      resolve(resultArray);
    });

    rg.on('error', (error) => {
      clearTimeout(timeoutHandle);
      handlerLog.error('[search] ripgrep error:', error);
      resolve([]);
    });
  });
}
