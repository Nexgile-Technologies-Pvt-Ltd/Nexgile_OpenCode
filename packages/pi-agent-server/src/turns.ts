/**
 * Commands take turns (LST-4). A model may ask for any number of commands in one message, and each one is a process with its helpers: a few hundred at
 * once reach the workspace's limit of processes, then none of them gets on and the chat stands still for ever. So a chat has at most so many at
 * work; the others wait in the order in which the model asked, and whoever is stopped meanwhile leaves the line.
 */
export function turns(most: number): <T>(work: () => Promise<T>, signal?: AbortSignal) => Promise<T> {
  let atWork = 0;
  const waiting: Array<() => void> = [];
  return async (work, signal) => {
    if (atWork < most) atWork++;
    else {
      await new Promise<void>((resolve, reject) => {
        const stop = () => {
          waiting.splice(waiting.indexOf(go), 1);
          reject(new Error('Operation aborted'));
        };
        // the place goes from hand to hand, so nobody who comes later can take it
        const go = () => {
          signal?.removeEventListener('abort', stop);
          resolve();
        };
        if (signal?.aborted) return reject(new Error('Operation aborted'));
        signal?.addEventListener('abort', stop, { once: true });
        waiting.push(go);
      });
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else atWork--;
    }
  };
}
