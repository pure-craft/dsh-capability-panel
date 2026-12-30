import { describe, expect, it, vi } from 'vitest';
import { createRouteHandler } from '../../src/host/route.js';

async function call(path: string, method = 'GET', body?: unknown, available = true, contentType = 'application/json') {
  const listeners = new Map<string, (value?: unknown) => void>();
  const read = vi.fn(() => Promise.resolve({ coverage: {} }));
  const startBackfill = vi.fn(() => ({ status: 'running', processedSessions: 0, remainingSessions: 2, skippedSessions: 0, warnings: [] }));
  const backfillStatus = vi.fn(() => ({ status: 'done', processedSessions: 1, remainingSessions: 0, skippedSessions: 0, warnings: [] }));
  const cancelBackfill = vi.fn();
  let settings = {
    presets: { alpha: ['bash'] },
    presetSkills: { alpha: ['writing'] },
    sessions: { s1: { skills: { writing: false }, mcpServers: {}, mcpTools: {}, systemTools: {} } },
    ...(body === 'unset' ? {} : { insightsEntry: true }),
  };
  const replace = vi.fn((next: object) => { settings = next as typeof settings; return Promise.resolve(); });
  const handler = createRouteHandler({ get: () => undefined } as never, {} as never, {} as never, {}, {} as never, {} as never,
    available ? { read, startBackfill, backfillStatus, cancelBackfill } as never : undefined,
    available ? { scope: () => ({ get: () => settings, replace }), serialize: async work => work() } : undefined);
  let status = 0;
  let text = '';
  const pending = handler({ method, url: `/api/capability-panel/insights${path}`, headers: { host: '127.0.0.1', 'content-type': contentType }, on(event: string, fn: (value?: unknown) => void) { listeners.set(event, fn); } },
    { writeHead(code: number) { status = code; }, end(value?: string) { text = value ?? ''; } });
  listeners.get('data')?.(JSON.stringify(body ?? {})); listeners.get('end')?.();
  await pending;
  return { status, text, read, startBackfill, backfillStatus, cancelBackfill, replace, settings };
}
describe('insights routes', () => {
  it('passes bounded scope selectors to read and backfill', async () => {
    const get = await call('?session=s&scope=global&preset=dev&range=7d');
    expect((await call('')).status).toBe(200);
    expect(get.status).toBe(200);
    expect(get.read).toHaveBeenCalledWith({ sessionId: 's', scope: 'global', presetId: 'dev', range: '7d' });
    expect((await call('?scope=global&range=all')).read).toHaveBeenCalledWith({ scope: 'global', range: 'all' });
    const post = await call('/backfill?session=s&range=30d', 'POST');
    expect(post.startBackfill).toHaveBeenCalledWith({ sessionId: 's', scope: 'workspace', range: '30d' });
    expect(JSON.parse(post.text)).toMatchObject({ status: 'running', remainingSessions: 2 });
    const limited = await call('/backfill?session=s&limit=20', 'POST');
    expect(limited.startBackfill).toHaveBeenLastCalledWith({ sessionId: 's', scope: 'workspace', limit: 20 });
    const maximum = await call('/backfill?limit=10000', 'POST');
    expect(maximum.startBackfill).toHaveBeenLastCalledWith({ scope: 'workspace', limit: 10000 });
    const filtered = await call('/backfill?session=s&days=90&sessionKind=main&preset=dev&limit=20', 'POST');
    expect(filtered.startBackfill).toHaveBeenLastCalledWith({
      sessionId: 's', scope: 'workspace', days: 90, sessionKind: 'main', presetId: 'dev', limit: 20,
    });
    const defaultMode = await call('/backfill?preset=&sessionKind=all', 'POST');
    expect(defaultMode.startBackfill).toHaveBeenLastCalledWith({ scope: 'workspace', presetId: '', sessionKind: 'all' });
    const readDefaultMode = await call('?preset=');
    expect(readDefaultMode.read).toHaveBeenLastCalledWith({ scope: 'workspace', presetId: '' });
  });
  it('starts, polls and cancels background backfill jobs', async () => {
    const status = await call('/backfill/status');
    expect(status.status).toBe(200);
    expect(status.backfillStatus).toHaveBeenCalledOnce();
    expect(JSON.parse(status.text)).toMatchObject({ status: 'done', processedSessions: 1 });
    const cancel = await call('/backfill/cancel', 'POST');
    expect(cancel.status).toBe(200);
    expect(cancel.cancelBackfill).toHaveBeenCalledOnce();
    expect(cancel.backfillStatus).toHaveBeenCalledOnce();
  });

  it('persists only visibility with all other settings preserved', async () => {
    expect(JSON.parse((await call('/preferences')).text)).toEqual({ insightsEntry: true });
    expect(JSON.parse((await call('/preferences', 'GET', 'unset')).text)).toEqual({ insightsEntry: true });
    const result = await call('/preferences', 'POST', { insightsEntry: false });
    expect(result.status).toBe(200);
    expect(result.settings).toEqual({
      presets: { alpha: ['bash'] },
      presetSkills: { alpha: ['writing'] },
      sessions: { s1: { skills: { writing: false }, mcpServers: {}, mcpTools: {}, systemTools: {} } },
      insightsEntry: false,
    });
    expect(JSON.parse(result.text)).toEqual({ insightsEntry: false });
  });
  it.each([
    ['', 'POST', undefined, true, 'application/json', 405],
    ['/backfill', 'GET', undefined, true, 'application/json', 405],
    ['/backfill', 'POST', {}, true, 'text/plain', 415],
    ['?scope=invalid', 'GET', undefined, true, 'application/json', 400],
    ['?range=14d', 'GET', undefined, true, 'application/json', 400],
    ['?range=7d&range=all', 'GET', undefined, true, 'application/json', 400],
    ['/backfill?range=', 'POST', undefined, true, 'application/json', 400],
    ['?limit=20', 'GET', undefined, true, 'application/json', 400],
    ['/backfill?limit=0', 'POST', undefined, true, 'application/json', 400],
    ['/backfill?limit=10001', 'POST', undefined, true, 'application/json', 400],
    ['/backfill/status', 'POST', undefined, true, 'application/json', 405],
    ['/backfill/cancel', 'GET', undefined, true, 'application/json', 405],
    ['/backfill/cancel', 'POST', {}, true, 'text/plain', 415],
    ['/backfill/status', 'GET', undefined, false, 'application/json', 503],
    ['/backfill/cancel', 'POST', {}, false, 'application/json', 503],
    ['/backfill?limit=1&limit=2', 'POST', undefined, true, 'application/json', 400],
    ['?days=7', 'GET', undefined, true, 'application/json', 400],
    ['?sessionKind=main', 'GET', undefined, true, 'application/json', 400],
    ['/backfill?days=', 'POST', undefined, true, 'application/json', 400],
    ['/backfill?days=0', 'POST', undefined, true, 'application/json', 400],
    ['/backfill?days=3651', 'POST', undefined, true, 'application/json', 400],
    ['/backfill?days=7&days=30', 'POST', undefined, true, 'application/json', 400],
    ['/backfill?sessionKind=derived', 'POST', undefined, true, 'application/json', 400],
    ['/backfill?sessionKind=main&sessionKind=all', 'POST', undefined, true, 'application/json', 400],
    ['', 'GET', undefined, false, 'application/json', 503],
    ['/preferences', 'GET', undefined, false, 'application/json', 503],
    ['/preferences', 'DELETE', undefined, true, 'application/json', 405],
    ['/preferences', 'POST', {}, true, 'application/json', 400],
    ['/preferences', 'POST', {}, true, 'text/plain', 415],
  ] as const)('rejects invalid request %#', async (path, method, body, available, type, status) => {
    expect((await call(path, method, body, available, type)).status).toBe(status);
  });
});
