/**
 * What a browser_tool result with a screenshot gives the model (BRW-15).
 *
 * A model that sees images gets the picture. A model that cannot see images (a custom endpoint's
 * model with image input off) never gets it: the screenshot is saved in the session's folder for
 * the person (the transcript shows it), and the result names the file and says that the picture
 * was not shown (`TEXT_ONLY_SCREENSHOT`), so the model judges the page from the snapshot. The
 * session says so once in its chat ("Screens are checked as text only …", `onBrowserTextOnly`).
 */

import { saveBinaryResponse } from '../utils/binary-detection.ts';
import { SCREEN_LOOK_NOTE } from '../modes/prompts/screen-fix-rule.ts';
import { isLocalAppUrl } from './screen-recheck.ts';

/** Said under a screenshot a text-only model took, in place of the picture. */
export const TEXT_ONLY_SCREENSHOT =
  'Your model cannot see images: this screenshot was saved for the person, not shown to you. Judge the page from browser_tool snapshot.';

/** The session's model, as a browser screenshot's result sees it. */
export interface BrowserModelVision {
  seesImages: boolean;
  /** The model's id, for the chat's notice. */
  model: string;
  /**
   * The mode's "Check UI changes in the browser" is in force for this model (BRW-15): a screenshot of
   * the app running here ends with `SCREEN_LOOK_NOTE` (look at all of it and fix what it shows).
   */
  checksScreens?: boolean;
}

export interface BrowserScreenshotImage {
  data: string;
  mimeType: string;
  sizeBytes?: number;
}

export interface BrowserScreenshotResult {
  text: string;
  /** The picture for the model; missing for a model that cannot see images. */
  image?: { data: string; mimeType: string };
  /** A full-page screenshot's other parts, in order after `image` (BRW-14). */
  moreImages?: Array<{ data: string; mimeType: string }>;
  /** The picture was kept from the model. */
  textOnly: boolean;
}

/** The lines that name a saved screenshot and show it in the transcript. */
function savedScreenshotLines(sessionPath: string, image: BrowserScreenshotImage): string {
  const buffer = Buffer.from(image.data, 'base64');
  const ext = image.mimeType === 'image/jpeg' ? 'jpg' : 'png';
  const saved = saveBinaryResponse(sessionPath, `browser-screenshot.${ext}`, buffer, image.mimeType);
  if (saved.type !== 'file_download') {
    const size = Math.round((image.sizeBytes ?? buffer.length) / 1024);
    return `\n\n[Screenshot captured (${size}KB ${image.mimeType}) but failed to save: ${saved.error}]`;
  }
  return [
    '',
    `Saved screenshot: ${saved.path}`,
    '',
    '```image-preview',
    JSON.stringify({ src: saved.path, title: 'Browser Screenshot' }, null, 2),
    '```',
  ].join('\n');
}

/**
 * The result of a browser command that took a screenshot. `save` keeps the file in the session's
 * folder even for a model that sees the picture (Pi shows screenshots through the saved file); a
 * text-only model's screenshot is always saved when there is a session folder.
 */
export function browserScreenshotResult(args: {
  text: string;
  image: BrowserScreenshotImage;
  vision: BrowserModelVision | undefined;
  sessionPath?: string;
  save?: boolean;
  /** The page the screenshot shows (for `SCREEN_LOOK_NOTE`). */
  pageUrl?: string;
  /** A full-page screenshot's other parts (BRW-14). */
  moreImages?: BrowserScreenshotImage[];
}): BrowserScreenshotResult {
  const seesImages = args.vision?.seesImages !== false;
  const more = args.moreImages ?? [];
  let text = args.text;
  if (args.sessionPath && (args.save || !seesImages)) {
    text += savedScreenshotLines(args.sessionPath, args.image);
    for (const image of more) text += savedScreenshotLines(args.sessionPath, image);
  }
  if (seesImages) {
    if (args.vision?.checksScreens && isLocalAppUrl(args.pageUrl)) text += `\n\n${SCREEN_LOOK_NOTE}`;
    return {
      text,
      image: { data: args.image.data, mimeType: args.image.mimeType },
      ...(more.length > 0 ? { moreImages: more.map(image => ({ data: image.data, mimeType: image.mimeType })) } : {}),
      textOnly: false,
    };
  }
  return { text: `${text}\n\n${TEXT_ONLY_SCREENSHOT}`, textOnly: true };
}
