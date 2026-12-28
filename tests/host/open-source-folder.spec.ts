import { describe, expect, it, vi } from 'vitest';

import { openSourceFolder } from '../../src/host/open-source-folder.js';
import type { DesktopFilesLike } from '../../src/host/types.js';

function desktopFiles(overrides: Partial<DesktopFilesLike> = {}): DesktopFilesLike {
  return {
    canOpen: () => true,
    open: () => Promise.resolve(undefined),
    ...overrides,
  };
}

describe('openSourceFolder', () => {
  it('opens through DSH 0.4 desktopFiles', async () => {
    const open = vi.fn(() => Promise.resolve(undefined));
    await expect(openSourceFolder(desktopFiles({ open }), '/ws/.dsh/skills')).resolves.toBe('host');
    expect(open).toHaveBeenCalledWith({ path: '/ws/.dsh/skills' }, expect.any(AbortSignal));
  });

  it('propagates a Host refusal instead of falling back locally', async () => {
    const open = vi.fn(() => Promise.reject(new Error('Path has no verified Host path')));
    await expect(openSourceFolder(desktopFiles({ open }), '/etc')).rejects.toThrow('Path has no verified Host path');
  });

  it('reports unsupported when the Host has no desktop opener', async () => {
    const open = vi.fn(() => Promise.resolve(undefined));
    await expect(openSourceFolder(desktopFiles({ canOpen: () => false, open }), '/ws')).resolves.toBe('unsupported');
    expect(open).not.toHaveBeenCalled();
  });

  it('reports unsupported for a missing or partial desktopFiles service', async () => {
    await expect(openSourceFolder(undefined, '/a')).resolves.toBe('unsupported');
    await expect(openSourceFolder({ canOpen: () => true } as unknown as DesktopFilesLike, '/a')).resolves.toBe('unsupported');
    await expect(openSourceFolder({ open: () => Promise.resolve(undefined) } as unknown as DesktopFilesLike, '/b')).resolves.toBe('unsupported');
  });
});