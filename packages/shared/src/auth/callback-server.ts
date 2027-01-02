import { createServer as createHttpServer, type Server } from 'http';
import { URL } from 'url';
import { generateCallbackPage, type AppType } from './callback-page.ts';

// Re-export for backwards compatibility
export { generateCallbackPage, type AppType } from './callback-page.ts';

const START_PORT = 6477;
const MAX_PORT_ATTEMPTS = 100;

export interface CallbackPayload {
  // For now just the query params. In the future we may extend this with other request properties.
  query: Record<string, string>;
}

export interface CallbackServer {
  promise: Promise<CallbackPayload>;
  url: string;
  /**
   * The sign-in whose answer this server waits for: say it before the browser opens. Every page in the person's browser
   * and every program on the computer can open this address, so an answer without this state is none of ours: it gets a
   * page that says so, and the wait goes on. Nothing is taken before a state is known.
   */
  expectState: (state: string) => void;
  /** Close the callback server. Call this on component unmount to clean up. */
  close: () => void | Promise<void>;
}

/**
 * Attempt to bind an HTTP server to the given port.
 * Resolves on success, rejects on error (e.g. EADDRINUSE).
 */
function tryBind(server: Server, port: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    // Use 'localhost' consistently for both the bind address and the URL
    // that callers construct (avoids subtle mismatches between 127.0.0.1 and localhost).
    server.listen(port, 'localhost', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

export interface CreateCallbackServerOptions {
  appType?: AppType;
  /** Deep link URL to redirect to after successful auth (e.g., nexgilecode://auth-complete) */
  deeplinkUrl?: string;
  /** Fixed port to bind to. If set, only that port is tried (no range scanning). */
  port?: number;
  /** URL paths to accept as callbacks. Default: ['/callback', '/oauth/callback']. */
  callbackPaths?: string[];
}

/**
 * What ends the wait: the answer that carries the sign-in's own state, or a refusal without any state. Some providers leave
 * the state out of a refusal; its own words could then be anybody's, so only the plain code of it is kept (RFC 6749, 4.1.2.1).
 */
export function answerOfSignIn(query: Record<string, string>, state: string | null): Record<string, string> | null {
  if (state === null || state === '') return null;
  if (query.state === state) return query;
  if (query.state === undefined && query.code === undefined && /^[a-z_]{1,60}$/.test(query.error ?? '')) return { error: query.error!, state };
  return null;
}

/**
 * Creates an OAuth callback server by binding directly to a port in the range
 * START_PORT .. START_PORT + MAX_PORT_ATTEMPTS - 1.
 *
 * Unlike a check-then-bind approach, this eliminates the TOCTOU race condition
 * by attempting to bind the real server on each candidate port. If the port is
 * already in use (EADDRINUSE), the server is closed and the next port is tried.
 */
export async function createCallbackServer(options?: CreateCallbackServerOptions): Promise<CallbackServer> {
  const appType = options?.appType ?? 'terminal';
  const deeplinkUrl = options?.deeplinkUrl;
  const allowedPaths = new Set(options?.callbackPaths ?? ['/callback', '/oauth/callback']);

  let server: Server | null = null;
  let boundPort: number | null = null;
  let resolveCallback: ((payload: CallbackPayload) => void) | null = null;
  let rejectCallback: ((error: Error) => void) | null = null;
  let awaitedState: string | null = null;

  const callbackPromise = new Promise<CallbackPayload>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });

  // Stop listening and keep no connection open. A browser reuses a keep-alive
  // connection to the same host and port, so a server that only stopped
  // listening went on receiving the next flow's callback on this port (the
  // desktop app's account sign-in followed at once by its workspace source's
  // sign-in), and the new server never saw it. Every answer therefore says
  // `Connection: close`, and idle connections are dropped here.
  const shutDown = () => {
    if (!server) return;
    const closing = server;
    server = null;
    closing.close();
    closing.closeIdleConnections?.();
  };

  // Build the request handler. It closes over `boundPort` which is set before
  // any requests can arrive (the browser isn't opened until after we return).
  const requestHandler = async (req: import('http').IncomingMessage, res: import('http').ServerResponse) => {
    try {
      const url = new URL(req.url || '/', `http://localhost:${boundPort}`);

      if (!allowedPaths.has(url.pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        // Not a callback (the browser's /favicon.ico): keep waiting for it.
        res.end('Not found');
        return;
      }

      const given: Record<string, string> = {};
      url.searchParams.forEach((value, key) => {
        given[key] = value;
      });
      const query = answerOfSignIn(given, awaitedState);
      if (!query) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(generateCallbackPage({
          title: 'Authorization Failed',
          isSuccess: false,
          errorDetail: 'this page does not belong to the sign-in that is waiting.',
          appType,
        }));
        return;
      }

      const payload: CallbackPayload = {
        query,
      };

      // Check if this looks like a successful auth callback
      const hasCode = !!query.code;
      const hasError = !!query.error;

      // Send a styled success/error page
      const html = generateCallbackPage({
        title: hasError ? 'Authorization Failed' : 'Authorization Complete',
        isSuccess: hasCode && !hasError,
        errorDetail: query.error_description || query.error,
        appType,
        deeplinkUrl: (hasCode && !hasError) ? deeplinkUrl : undefined,
      });

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
      res.end(html);

      shutDown();

      if (resolveCallback) {
        resolveCallback(payload);
      }
    } catch (error) {
      const html = generateCallbackPage({
        title: 'Error',
        isSuccess: false,
        errorDetail: error instanceof Error ? error.message : 'Internal Server Error',
        appType,
      });

      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
      res.end(html);

      shutDown();

      if (rejectCallback) {
        rejectCallback(error instanceof Error ? error : new Error(String(error)));
      }
    }
  };

  // Port selection: fixed port (options.port) or scan default range.
  const fixedPort = options?.port;
  const portStart = fixedPort ?? START_PORT;
  const portAttempts = fixedPort != null ? 1 : MAX_PORT_ATTEMPTS;

  for (let i = 0; i < portAttempts; i++) {
    const port = portStart + i;
    const candidate = createHttpServer(requestHandler);

    try {
      await tryBind(candidate, port);
      // Bind succeeded — wire up the error handler for runtime errors
      // and propagate them to the callback promise.
      server = candidate;
      boundPort = port;
      server.on('error', (err) => {
        rejectCallback?.(err instanceof Error ? err : new Error(String(err)));
      });
      break;
    } catch (err: unknown) {
      // Port in use — close the candidate and try the next one
      candidate.close();
      const isAddressInUse =
        err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'EADDRINUSE';
      if (!isAddressInUse) {
        // Unexpected error (e.g. permission denied) — propagate immediately
        throw err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  if (server === null || boundPort === null) {
    if (fixedPort != null) {
      throw new Error(`Port ${fixedPort} is already in use`);
    }
    throw new Error(`No available port found in range ${START_PORT}-${START_PORT + MAX_PORT_ATTEMPTS - 1}`);
  }

  const callbackUrl = `http://localhost:${boundPort}`;

  return {
    promise: callbackPromise,
    url: callbackUrl,
    expectState: (state) => { awaitedState = state; },
    close: shutDown,
  };
}
