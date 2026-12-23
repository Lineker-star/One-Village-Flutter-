/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** A new version found this soon after launch is applied straight away (nothing typed yet). */
export const LAUNCH_WINDOW_MS = 20_000;
/** Coming back after at least this long in the background counts as a fresh start. */
export const LONG_BACKGROUND_MS = 10 * 60_000;

/**
 * Whether the Android app may reload into a waiting new version on its own. Only in the app (the
 * website keeps the "new version" banner), only while the page is visible (a photo picker or the
 * camera hides it), and only right after launch or after a long time in the background.
 */
export function shouldAutoApplyUpdate(s: {
  native: boolean;
  visible: boolean;
  msSinceStart: number;
  msInBackground: number;
}): boolean {
  if (!s.native || !s.visible) return false;
  return s.msSinceStart <= LAUNCH_WINDOW_MS || s.msInBackground >= LONG_BACKGROUND_MS;
}
