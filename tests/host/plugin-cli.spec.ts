import { describe, expect, it } from 'vitest';
import { PluginCliRegistry, type PluginCliOwner } from '../../src/host/plugin-cli.js';

function owner() {
  const cleanups: (() => void)[] = [];
  const instance: PluginCliOwner = {
    effect(factory) {
      cleanups.push(factory());
    },
  };
  return { instance, cleanups };
}

describe('plugin CLI registry', () => {
  it('registers, updates in place, sorts snapshots and copies preset lists', () => {
    const registry = new PluginCliRegistry();
    const plugin = owner();
    const first = registry.register(plugin.instance, {
      packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Old usage', presetIds: ['dev'],
    });
    const updated = registry.register(plugin.instance, {
      packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'New usage', presetIds: ['ops'],
    });
    registry.register(plugin.instance, { packageName: '@acme/dsh-jira', name: 'alpha-cli', usage: 'Alpha usage' });

    const entries = registry.list();
    expect(entries).toEqual([
      { packageName: '@acme/dsh-jira', name: 'alpha-cli', usage: 'Alpha usage' },
      { packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'New usage', presetIds: ['ops'] },
    ]);
    expect(entries[1]?.presetIds).not.toBe(registry.list()[1]?.presetIds);
    first.dispose();
    expect(registry.list()).toHaveLength(2);
    updated.dispose();
    expect(registry.list().map((entry) => entry.name)).toEqual(['alpha-cli']);
    updated.dispose();
    expect(registry.list().map((entry) => entry.name)).toEqual(['alpha-cli']);
  });

  it('rejects conflicting owners, capacity overflows and invalid declarations', () => {
    const registry = new PluginCliRegistry(1);
    const one = owner();
    const two = owner();
    registry.register(one.instance, { packageName: '@acme/one', name: 'one-cli', usage: 'One' });
    expect(() => registry.register(two.instance, { packageName: '@acme/two', name: 'one-cli', usage: 'Two' })).toThrow('already registered by @acme/one');
    expect(() => registry.register(two.instance, { packageName: '@acme/two', name: 'two-cli', usage: 'Two' })).toThrow('At most 1');
    expect(() => registry.register(two.instance, { packageName: '@acme/two', name: 'bad name', usage: 'Two' })).toThrow('Invalid CLI plugin name');
    registry.register(one.instance, { packageName: '@acme/one', name: 'one-cli', usage: 'Updated' });
    expect(registry.list()).toEqual([{ packageName: '@acme/one', name: 'one-cli', usage: 'Updated' }]);
  });

  it('withdraws registrations when the caller effect or handle is disposed', () => {
    const registry = new PluginCliRegistry();
    const plugin = owner();
    const handle = registry.register(plugin.instance, { packageName: '@acme/one', name: 'one-cli', usage: 'One' });
    plugin.cleanups.forEach((cleanup) => { cleanup(); });
    expect(registry.list()).toEqual([]);
    handle.dispose();
    expect(registry.list()).toEqual([]);
    registry.register(plugin.instance, { packageName: '@acme/one', name: 'one-cli', usage: 'Again' });
    // Disposing an older cleanup must not remove the newer registration.
    plugin.cleanups[0]?.();
    expect(registry.list()).toHaveLength(1);
  });
});
