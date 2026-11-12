/**
 * Computer use: screenshot size, coordinate mapping, which window is at a point, and
 * blacking windows out of a screenshot (pure helpers, no platform code).
 */

import type { ComputerUseRect, ComputerUseWindow } from './types.ts';

/**
 * Screenshots are scaled down to what vision models take in without shrinking them again:
 * at most 1568 px on the long edge and about 1.15 megapixels (Anthropic's image guidance;
 * other providers accept these sizes too). Coordinates the agent passes are in the scaled
 * image and are mapped back to the screen.
 */
export const MAX_SCREENSHOT_LONG_EDGE = 1568;
export const MAX_SCREENSHOT_PIXELS = 1_150_000;

export interface ScreenshotSize {
  width: number;
  height: number;
  /** Image pixels per logical pixel (1 when not scaled). */
  scale: number;
}

/** Size of the screenshot of an area of `width` x `height` logical pixels. */
export function screenshotSize(width: number, height: number): ScreenshotSize {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, MAX_SCREENSHOT_LONG_EDGE / Math.max(w, h), Math.sqrt(MAX_SCREENSHOT_PIXELS / (w * h)));
  if (scale >= 1) return { width: w, height: h, scale: 1 };
  return {
    width: Math.max(1, Math.floor(w * scale)),
    height: Math.max(1, Math.floor(h * scale)),
    scale,
  };
}

/** Screen point (logical pixels) of image pixel `point` in a screenshot of `area`. */
export function imagePointToScreen(
  point: { x: number; y: number },
  area: ComputerUseRect,
  image: { width: number; height: number },
): { x: number; y: number } {
  const sx = area.width / image.width;
  const sy = area.height / image.height;
  return {
    x: area.x + Math.min(area.width - 1, Math.floor(point.x * sx + (sx > 1 ? sx / 2 : 0))),
    y: area.y + Math.min(area.height - 1, Math.floor(point.y * sy + (sy > 1 ? sy / 2 : 0))),
  };
}

/** Image pixel of screen point `point` in a screenshot of `area` (may fall outside the image). */
export function screenPointToImage(
  point: { x: number; y: number },
  area: ComputerUseRect,
  image: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: Math.floor((point.x - area.x) * image.width / area.width),
    y: Math.floor((point.y - area.y) * image.height / area.height),
  };
}

export function rectContains(rect: ComputerUseRect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
}

/** The whole window, title bar and borders included. */
export function outerBounds(window: ComputerUseWindow): ComputerUseRect {
  return window.frame ?? window.bounds;
}

/** Windows (in the given order) whose frame contains the screen point. */
export function windowsAt(windows: readonly ComputerUseWindow[], x: number, y: number): ComputerUseWindow[] {
  return windows.filter(w => rectContains(outerBounds(w), x, y));
}

/** Intersection of two rectangles, or null. */
export function intersectRects(a: ComputerUseRect, b: ComputerUseRect): ComputerUseRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Black out windows in a raw 32-bit bitmap (4 bytes per pixel, rows `width * 4` bytes, any
 * channel order with alpha last) that shows `area` of the screen at 1 image pixel per logical
 * pixel. Changes `bitmap` in place and returns the windows that were blacked out.
 *
 * With `ordered` (front to back) each pixel follows the window on top of it: a hidden window
 * is blacked out only where it shows, and an allowed window in front of it stays visible.
 * Without an order every hidden window's whole area is blacked out.
 */
export function maskWindowsInBitmap(
  bitmap: Uint8Array,
  width: number,
  height: number,
  area: ComputerUseRect,
  stack: { windows: readonly ComputerUseWindow[]; ordered: boolean },
  hide: (window: ComputerUseWindow) => boolean,
): ComputerUseWindow[] {
  const image = { x: area.x, y: area.y, width, height };
  const visible = stack.windows
    .map(w => ({ window: w, rect: intersectRects(outerBounds(w), image), hidden: hide(w) }))
    .filter((entry): entry is { window: ComputerUseWindow; rect: ComputerUseRect; hidden: boolean } => entry.rect !== null);
  const hiddenWindows = visible.filter(entry => entry.hidden);
  if (hiddenWindows.length === 0) return [];

  const fill = (rect: ComputerUseRect) => {
    for (let row = rect.y - area.y; row < rect.y - area.y + rect.height; row++) {
      let offset = (row * width + (rect.x - area.x)) * 4;
      for (let col = 0; col < rect.width; col++, offset += 4) {
        bitmap[offset] = 0;
        bitmap[offset + 1] = 0;
        bitmap[offset + 2] = 0;
        bitmap[offset + 3] = 255;
      }
    }
  };

  if (!stack.ordered) {
    for (const entry of hiddenWindows) fill(entry.rect);
    return hiddenWindows.map(entry => entry.window);
  }

  // Back to front: a hidden window is blacked out, an allowed window's pixels are put back (not those
  // of a pop-up that may be transparent: what shows through it could be a hidden window).
  const original = Uint8Array.from(bitmap);
  const copy = (rect: ComputerUseRect) => {
    const rowBytes = rect.width * 4;
    for (let row = rect.y - area.y; row < rect.y - area.y + rect.height; row++) {
      const offset = (row * width + (rect.x - area.x)) * 4;
      bitmap.set(original.subarray(offset, offset + rowBytes), offset);
    }
  };
  // Windows behind the backmost hidden window keep their pixels, so the walk starts there.
  const lastHidden = visible.length - 1 - [...visible].reverse().findIndex(entry => entry.hidden);
  for (let i = lastHidden; i >= 0; i--) {
    const entry = visible[i]!;
    if (entry.hidden) fill(entry.rect);
    else if (!entry.window.seeThrough) copy(entry.rect);
  }
  return hiddenWindows.map(entry => entry.window);
}
