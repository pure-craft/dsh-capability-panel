import { describe, expect, it, vi } from 'vitest';
import { readConfiguredMcpServers, restartMcpServer } from '../../src/host/mcp-connections.js';
import { HttpError } from '../../src/host/errors.js';
import type { HostServices, McpManagerLike } from '../../src/host/types.js';

function entry(name: unknown, serverName: unknown, options: { disabled?: boolean } = {}) {
  const dispose = vi.fn(() => Promise.resolve());
  const refresh = vi.fn(() => Promise.resolve());
  return {
    disabled: options.disabled === true,
    // The loader carries the package name on options.name, not a top-level field.
    options: { name, config: serverName === undefined ? undefined : { serverName } },
    _dispose: dispose,
    refresh,
  };
}

function hostWith(entries: readonly unknown[], manager?: McpManagerLike) {
  const loader = { entries: () => entries };
  return {
    get: (name: string) => (name === 'loader' ? loader : name === 'mcpManager' ? manager : undefined),
  } as HostServices;
}

describe('readConfiguredMcpServers', () => {
  it('includes offline managed servers alongside legacy declarations, but not disabled or removed rows', () => {
    const host = hostWith([
      entry('@deepseek-ai/dsh-mcp-client', 'legacy'),
      entry('@deepseek-ai/dsh-mcp-client', 'disabled'),
    ], {
      list: () => [
        { name: 'offline', configured: true, status: { state: 'failed' } },
        { name: 'disabled', configured: true, status: { state: 'disabled' } },
        { name: 'removed', configured: false, status: { state: 'failed' } },
      ],
      restart: vi.fn(),
    });
    expect([...readConfiguredMcpServers(host)]).toEqual(['offline', 'legacy']);
  });

  it('collects serverName only from mcp-client entries', () => {
    const servers = readConfiguredMcpServers(hostWith([
      entry('@deepseek-ai/dsh-mcp-client', 'ida'),
      entry('@deepseek-ai/dsh-mcp-client', 'dnspy'),
      // A same-key config on an unrelated plugin is not an MCP server.
      entry('some-other-plugin', 'impostor'),
      entry('@deepseek-ai/dsh-mcp-client', undefined),
      entry('@deepseek-ai/dsh-mcp-client', ''),
      entry('@deepseek-ai/dsh-mcp-client', 42),
      { options: { name: '@deepseek-ai/dsh-mcp-client', config: null }, _dispose: vi.fn(), refresh: vi.fn() },
      { options: { name: '@deepseek-ai/dsh-mcp-client', config: ['ida'] }, _dispose: vi.fn(), refresh: vi.fn() },
      { options: { name: '@deepseek-ai/dsh-mcp-client', config: 'ida' }, _dispose: vi.fn(), refresh: vi.fn() },
      // Duplicate declarations collapse to one name.
      entry('@deepseek-ai/dsh-mcp-client', 'ida'),
    ]));
    expect([...servers].sort()).toEqual(['dnspy', 'ida']);
  });

  it('skips deliberately disabled entries — they are off by config, not offline', () => {
    const servers = readConfiguredMcpServers(hostWith([
      entry('@deepseek-ai/dsh-mcp-client', 'ida'),
      entry('@deepseek-ai/dsh-mcp-client', 'dnspy', { disabled: true }),
    ]));
    expect([...servers]).toEqual(['ida']);
  });

  it('returns empty without a loader and degrades when the walk fails', () => {
    expect(readConfiguredMcpServers({} as never).size).toBe(0);
    const broken = {
      get: (name: string) => (name === 'loader'
        ? {
            *entries() {
              yield entry('@deepseek-ai/dsh-mcp-client', 'ida');
              throw new Error('mid-reload');
            },
          }
        : undefined),
    } as never;
    expect([...readConfiguredMcpServers(broken)]).toEqual(['ida']);
  });

  it('still lists directly mounted clients when the manager read fails', () => {
    const host = hostWith([entry('@deepseek-ai/dsh-mcp-client', 'legacy')], {
      list: () => { throw new Error('mid-reload'); },
      restart: vi.fn(),
    });
    expect([...readConfiguredMcpServers(host)]).toEqual(['legacy']);
  });
});

describe('restartMcpServer', () => {
  it('delegates to the manager for a live declaration and leaves the Loader alone', async () => {
    const target = entry('@deepseek-ai/dsh-mcp-client', 'offline');
    const restart = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const host = hostWith([target], {
      list: () => [{ name: 'offline', configured: true, status: { state: 'failed' } }],
      restart,
    });
    await restartMcpServer(host, 'offline');
    expect(restart).toHaveBeenCalledExactlyOnceWith('offline');
    expect(target._dispose).not.toHaveBeenCalled();
    restart.mockRejectedValueOnce(new Error('cleanup incomplete'));
    await expect(restartMcpServer(host, 'offline')).rejects.toThrow('cleanup incomplete');
    expect(target._dispose).not.toHaveBeenCalled();
  });

  it('rejects a disabled managed server and does not treat retained records as declarations', async () => {
    const restart = vi.fn();
    const host = hostWith([], {
      list: () => [
        { name: 'disabled', configured: true, status: { state: 'disabled' } },
        { name: 'removed', configured: false, status: { state: 'closed' } },
      ],
      restart,
    });
    await expect(restartMcpServer(host, 'disabled')).rejects.toMatchObject({ status: 409 });
    await expect(restartMcpServer(host, 'removed')).rejects.toMatchObject({ status: 404 });
    expect(restart).not.toHaveBeenCalled();
  });

  it('disposes then refreshes the matching entry', async () => {
    const target = entry('@deepseek-ai/dsh-mcp-client', 'ida');
    const other = entry('@deepseek-ai/dsh-mcp-client', 'dnspy');
    let finishDispose!: () => void;
    target._dispose.mockImplementation(() => new Promise<void>((resolve) => { finishDispose = resolve; }));
    const pending = restartMcpServer(hostWith([other, target]), 'ida');
    expect(target._dispose).toHaveBeenCalledOnce();
    expect(target.refresh).not.toHaveBeenCalled();
    finishDispose();
    await pending;
    expect(target._dispose).toHaveBeenCalledOnce();
    expect(target.refresh).toHaveBeenCalledOnce();
    expect(other._dispose).not.toHaveBeenCalled();
    expect(other.refresh).not.toHaveBeenCalled();
  });

  it('does not refresh after disposal fails and propagates refresh failures', async () => {
    const target = entry('@deepseek-ai/dsh-mcp-client', 'ida');
    target._dispose.mockRejectedValueOnce(new Error('dispose failed'));
    await expect(restartMcpServer(hostWith([target]), 'ida')).rejects.toThrow('dispose failed');
    expect(target.refresh).not.toHaveBeenCalled();
    target.refresh.mockRejectedValueOnce(new Error('refresh failed'));
    await expect(restartMcpServer(hostWith([target]), 'ida')).rejects.toThrow('refresh failed');
    expect(target.refresh).toHaveBeenCalledOnce();
  });

  it('404s when the server is not configured', async () => {
    await expect(restartMcpServer(hostWith([entry('@deepseek-ai/dsh-mcp-client', 'ida')]), 'ghost'))
      .rejects.toMatchObject({ status: 404 });
    await expect(restartMcpServer({} as never, 'ghost')).rejects.toMatchObject({ status: 404 });
  });

  it('404s when the loader walk fails', async () => {
    const broken = {
      get: (name: string) => (name === 'loader'
        ? {
            *entries(): Generator<never> {
              throw new Error('mid-reload');
            },
          } as never
        : undefined),
    } as never;
    await expect(restartMcpServer(broken, 'ida')).rejects.toMatchObject({ status: 404 });
  });

  it('409s when the entry is disabled in the host composition', async () => {
    const target = entry('@deepseek-ai/dsh-mcp-client', 'ida', { disabled: true });
    await expect(restartMcpServer(hostWith([target]), 'ida')).rejects.toSatisfy((error) => {
      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ status: 409 });
      return true;
    });
    expect(target._dispose).not.toHaveBeenCalled();
    expect(target.refresh).not.toHaveBeenCalled();
  });
});
