/**
 * Open one capability source folder on the user's own desktop.
 *
 * DSH owns this operation through `ctx.desktopFiles`: `canOpen()` folds in the
 * deployment's native-opening policy, and `open()` verifies the path through
 * the composed filesystem before handing it to the sandbox-aware native
 * opener. This plugin never falls back to its own shell command: a Host
 * refusal (for example a path outside the sandbox roots) must stay a refusal.
 */
import type { DesktopFilesLike } from './types.js';

/** Which opener ran; `unsupported` means the deployment ruled native opening out. */
export type OpenOutcome = 'host' | 'unsupported';

function isUsableDesktopFiles(opener: unknown): opener is DesktopFilesLike {
  return opener !== undefined && opener !== null
    && typeof (opener as Partial<DesktopFilesLike>).canOpen === 'function'
    && typeof (opener as Partial<DesktopFilesLike>).open === 'function';
}

/**
 * Open `path` through the Host's verified native opener.
 * @param opener - `desktopFiles` from the live Host context.
 * @param path - absolute folder path already resolved from the source key.
 * @returns whether the Host opened it or cannot open folders at all.
 */
export async function openSourceFolder(
  opener: DesktopFilesLike | undefined,
  path: string,
): Promise<OpenOutcome> {
  if (!isUsableDesktopFiles(opener) || !opener.canOpen()) return 'unsupported';
  const signal = new AbortController().signal;
  await opener.open({ path }, signal);
  return 'host';
}