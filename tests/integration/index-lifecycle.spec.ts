import { describe, expect, it, vi } from 'vitest';
import { apply } from '../../src/index.js';
import { ROUTE } from '../../src/host/route.js';

function captureInject() {
  let callback: ((scope?: unknown) => void) | undefined;
  const callbacks: unknown[] = [];
  const ctx = {
    inject: (services: string[], cb: (scope?: unknown) => void) => { callbacks.push(services); callback = cb; },
    get: () => undefined,
  };
  return { ctx, invoke: (scope?: unknown) => callback?.(scope), callbacks };
}

describe('settings form suppression', () => {
  it('turns off the auto-generated form through the injected settings scope and registers its disposer', () => {
    const disposeSettings = vi.fn();
    const configure = vi.fn(() => disposeSettings);
    const cleanups: (() => void)[] = [];
    const { ctx, invoke } = captureInject();
    ctx.get = (() => ({ configure })) as never;
    (ctx as Record<string, unknown>)['fiber'] = { entry: { id: 'capability-panel' } };
    (ctx as Record<string, unknown>)['effect'] = (factory: () => (() => void) | void) => {
      const cleanup = factory();
      if (cleanup !== undefined) cleanups.push(cleanup);
    };
    apply(ctx as never);
    expect(invoke).toBeTypeOf('function');
    invoke?.();
    expect(configure).toHaveBeenCalledWith({ auto: false }, { entry: { id: 'capability-panel' } });
    cleanups.forEach((cleanup) => { cleanup(); });
    expect(disposeSettings).toHaveBeenCalledOnce();
  });

  it('supports a scoped child service, ignores malformed settings and skips absent effects', () => {
    const configure = vi.fn(() => vi.fn());
    const { ctx, invoke } = captureInject();
    apply(ctx as never);
    // Scope object without get(): falls back to `scope.settings`.
    invoke?.({ settings: { configure } });
    expect(configure).toHaveBeenCalledOnce();
    // Missing settings or a settings object without configure(): ignored.
    invoke?.({ get: () => undefined });
    invoke?.({ get: () => ({}) });
    // No inject service at all is a no-op.
    apply({ get: () => undefined } as never);
  });
});

describe('lifecycle cleanup', () => {
  it('serves stats without warnings and contains teardown rejections', async () => {
    const disposeSettings = vi.fn();
    const teardowns: (() => void)[] = [];
    let handler: ((req: unknown, res: unknown) => Promise<void> | void) | undefined;
    const domain = {
      global: { get: () => ({ migrated: true }), set: () => Promise.resolve() },
      table: () => ({ entries: () => new Map().entries() }),
      close: () => Promise.reject(new Error('close failed')),
    };
    const ctx = {
      get: (name: string): unknown => {
        if (name === 'storageDomain') return { open: () => Promise.resolve(domain) };
        if (name === 'settings') return { configure: disposeSettings };
        return undefined;
      },
      inject: (_services: string[], cb: (scope?: unknown) => void) => { cb(); },
      on: () => {},
      effect: (factory: () => (() => void) | void) => {
        const cleanup = factory();
        if (cleanup !== undefined) teardowns.push(cleanup);
      },
      webServer: {
        register: ({ handler: registered }: { handler: typeof handler }) => {
          handler = registered;
          return vi.fn();
        },
      },
    };
    apply(ctx as never);
    expect(handler).toBeTypeOf('function');
    const response = { status: 0, headers: {} as Record<string, string>, body: '' };
    await handler?.(
      { method: 'GET', url: `${ROUTE}/stats`, headers: {} },
      {
        writeHead: (status: number, headers: Record<string, string>) => { response.status = status; response.headers = headers; },
        end: (body: string) => { response.body = body; },
      },
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ blocked: {}, records: [] });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(disposeSettings).toHaveBeenCalledWith({ auto: false }, undefined);
    teardowns.forEach((cleanup) => { cleanup(); });
    // Let the rejected stats.close() settle through its catch handler.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});