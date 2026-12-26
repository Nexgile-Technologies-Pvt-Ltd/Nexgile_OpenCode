import { i18n } from '@nexgile/shared/i18n'

/**
 * A write to the clipboard for a button that says "Copied". A browser that does not allow it answers with words of its
 * own ("Failed to execute 'writeText' on 'Clipboard': Write permission denied."), and an address without HTTPS has no
 * clipboard at all: the person reads what to do instead.
 */
export async function writeClipboard(write: () => Promise<void>): Promise<void> {
  try {
    await write()
  } catch (error) {
    throw new Error(i18n.t('artifacts.viewer.copyRefused'), { cause: error })
  }
}
