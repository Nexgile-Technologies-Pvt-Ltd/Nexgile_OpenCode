/**
 * The values of secrets are taken out of what a command prints while it comes (CTL-8, #2388). Pi cuts a long output and writes all of it into a file in the folder for
 * temporary files, which every chat of a cloud workspace can read: neither the cut, perhaps in the middle of a value, nor the file has one then.
 */
import type { BashOperations } from '@earendil-works/pi-coding-agent';
import { MaskedStream, type SecretMask } from '../../shared/src/agent/secret-output.ts';

export function withHiddenValues(operations: BashOperations, mask: SecretMask | null): BashOperations {
  if (!mask) return operations;
  return {
    ...operations,
    exec: async (command, cwd, options) => {
      const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
      const output = new MaskedStream(() => mask);
      const pass = (text: string): void => {
        if (text) options.onData(Buffer.from(text));
      };
      try {
        return await operations.exec(command, cwd, { ...options, onData: data => pass(output.write(decoder.decode(data, { stream: true }))) });
      } finally {
        pass(output.write(decoder.decode()) + output.end());
      }
    },
  };
}
