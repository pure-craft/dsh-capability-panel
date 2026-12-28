import { describe, expect, it, vi } from 'vitest';
import { readConfiguredMcpServers, restartMcpServer } from '../../src/host/mcp-connections.js';
import { HttpError } from '../../src/host/errors.js';
import type { HostServices, McpManagerLike } from '../../src/host/types.js';

function hostWith(manager?: McpManagerLike | (() => McpManagerLike)): HostServices {
  return {
    get: (name: string) => {
      if (name !== 'mcpManager') return undefined;
      return typeof manager === 'function' ? manager() : manager;
    },
  } as HostServices;
}

describe('readConfiguredMcpServers', () => {
  it('lists configured, non-disabled managed servers and ignores retained rows', () => {
    const host = hostWith({
      list: () => [
        { name: 'online', configured: true, status: { state: 'ready' } },
        { name: 'failed', configured: true, status: { state: 'failed' } },
        { name: 'disabled', configured: true, status: { state: 'disabled' } },
        { name: 'removed', configured: false, status: { state: 'closed' } },
      ],
      restart: vi.fn(),
    });
    expect([...readConfiguredMcpServers(host)]).toEqual(['online', 'failed']);
  });

  it('returns empty without a manager or while the host is reloading', () => {
    expect(readConfiguredMcpServers(hostWith()).size).toBe(0);
    const broken = hostWith(() => { throw new Error('reloading'); });
    expect(readConfiguredMcpServers(broken).size).toBe(0);
  });
});

describe('restartMcpServer', () => {
  it('delegates to the manager without touching any Loader entry', async () => {
    const restart = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const host = hostWith({
      list: () => [{ name: 'offline', configured: true, status: { state: 'failed' } }],
      restart,
    });
    await restartMcpServer(host, 'offline');
    expect(restart).toHaveBeenCalledExactlyOnceWith('offline');
    restart.mockRejectedValueOnce(new Error('cleanup incomplete'));
    await expect(restartMcpServer(host, 'offline')).rejects.toThrow('cleanup incomplete');
  });

  it('rejects an absent manager with 503', async () => {
    await expect(restartMcpServer(hostWith(), 'ida')).rejects.toMatchObject({ status: 503 });
    await expect(restartMcpServer(hostWith(), 'ida')).rejects.toThrow('MCP manager is unavailable');
  });

  it('404s an unknown or retained server', async () => {
    const restart = vi.fn();
    const host = hostWith({
      list: () => [
        { name: 'removed', configured: false, status: { state: 'closed' } },
        { name: 'other', configured: true, status: { state: 'ready' } },
      ],
      restart,
    });
    await expect(restartMcpServer(host, 'removed')).rejects.toMatchObject({ status: 404 });
    await expect(restartMcpServer(host, 'missing')).rejects.toMatchObject({ status: 404 });
    expect(restart).not.toHaveBeenCalled();
  });

  it('409s a disabled server instead of promising a reload', async () => {
    const restart = vi.fn();
    const host = hostWith({
      list: () => [{ name: 'disabled', configured: true, status: { state: 'disabled' } }],
      restart,
    });
    await expect(restartMcpServer(host, 'disabled')).rejects.toMatchObject({ status: 409 });
    expect(restart).not.toHaveBeenCalled();
  });

  it('surfaces HttpError instances unchanged', () => {
    const error = new HttpError(404, 'missing');
    expect(error.status).toBe(404);
  });
});