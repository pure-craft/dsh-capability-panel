import { Context } from '@deepseek-ai/cordis';
import { describe, expect, it, vi } from 'vitest';
import { CLI_PLUGINS_PATH, type CapabilityPanelCli } from '../../src/cli-contract.js';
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

describe('public CLI registration service', () => {
  it('exposes ctx.capabilityPanel under a Cordis context and mirrors registrations over the route', async () => {
    const root = new Context();
    let handler: ((req: unknown, res: unknown) => Promise<void> | void) | undefined;
    root.provide('webServer', {
      register: ({ handler: registered }: { handler: typeof handler }) => {
        handler = registered;
        return vi.fn();
      },
    });
    apply(root as never);
    const service = root.get('capabilityPanel') as CapabilityPanelCli;
    expect(typeof service.registerCli).toBe('function');
    const handle = service.registerCli({
      packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Query Jira issues.', presetIds: ['dev'],
    });

    async function call(method: string) {
      const response = { status: 0, body: '' };
      await handler?.(
        { method, url: `${ROUTE}${CLI_PLUGINS_PATH.replace(ROUTE, '')}`, headers: {} },
        {
          writeHead: (status: number) => { response.status = status; },
          end: (body: string) => { response.body = body; },
        },
      );
      return response;
    }

    const listed = await call('GET');
    expect(listed.status).toBe(200);
    expect(JSON.parse(listed.body)).toEqual({ entries: [
      { packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Query Jira issues.', presetIds: ['dev'] },
    ] });
    expect((await call('POST')).status).toBe(405);
    handle.dispose();
    expect(JSON.parse((await call('GET')).body)).toEqual({ entries: [] });
  });
});


it('ties child plugin registrations to the caller plugin lifecycle', async () => {
  const root = new Context();
  let handler: ((req: unknown, res: unknown) => Promise<void> | void) | undefined;
  root.provide('webServer', {
    register: ({ handler: registered }: { handler: typeof handler }) => {
      handler = registered;
      return vi.fn();
    },
  });
  apply(root as never);
  const fiber = await root.plugin({
    name: 'consumer',
    inject: ['capabilityPanel'],
    apply(ctx) {
      ctx.capabilityPanel.registerCli({ packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Jira usage.' });
    },
  });
  async function entries() {
    let body = '';
    await handler?.(
      { method: 'GET', url: `${ROUTE}${CLI_PLUGINS_PATH.replace(ROUTE, '')}`, headers: {} },
      { writeHead: () => {}, end: (value?: string) => { body = value ?? ''; } },
    );
    return (JSON.parse(body) as { entries: { name: string }[] }).entries.map((entry) => entry.name);
  }
  expect(await entries()).toEqual(['jira-cli']);
  await fiber.dispose();
  expect(await entries()).toEqual([]);
});
