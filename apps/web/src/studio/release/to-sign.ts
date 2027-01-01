/**
 * The file that somebody signs on another computer, and the command for it. Each has a name of its own: a second `to-sign.bin` in the same folder is
 * saved as `to-sign (1).bin`, and the command would sign the first one once more, whose signature does not fit.
 */

/** Of FNV-1a. It only tells two files with the same number apart, such as the one before a key was changed and the one after it. */
function shortOf(text: string): string {
  let sum = 0x811c9dc5
  for (let at = 0; at < text.length; at++) sum = Math.imul(sum ^ text.charCodeAt(at), 0x01000193)
  return (sum >>> 0).toString(16).padStart(8, '0')
}

/** `about`: what it is and its number, such as `refunds-1.2.0`. The name needs no quotes in a command. */
export function toSignName(about: string, toSign: string): string {
  const plain = about.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80)
  return `to-sign-${plain === '' ? '' : `${plain}-`}${shortOf(toSign)}.bin`
}

/** The command for OpenSSL 3, which takes the bytes as they are. */
export const signCommand = (file: string): string => `openssl pkeyutl -sign -rawin -inkey private-key.pem -in ${file} | base64 -w0`
