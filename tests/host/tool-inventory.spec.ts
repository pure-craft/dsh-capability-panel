import { describe, expect, it, vi } from 'vitest';

import { visibleToolInventory } from '../../src/host/tool-inventory.js';

describe('visibleToolInventory', () => {
  it('reads public tools.getAll(scope), de-duplicates names, and drops invalid rows', () => {
    const getAll = vi.fn((_scope?: unknown) => [
      { name: 'read', description: 'Read files' },
      { name: 'read', description: 'duplicate' },
      { name: '', description: 'blank' },
      { name: 4 },
      { name: 'bash' },
    ]);
    const scope = { id: 'agent' };
    const rows = visibleToolInventory({ getAll }, scope);
    expect(getAll).toHaveBeenCalledWith(scope);
    expect([...rows.values()]).toEqual([
      { name: 'read', description: 'Read files' },
      { name: 'bash' },
    ]);
  });

  it('degrades to empty when the registry is unavailable', () => {
    const error = new Error('not mounted');
    error.name = 'ToolRegistryUnavailableError';
    expect(visibleToolInventory({ getAll: () => { throw error; } }).size).toBe(0);
  });

  it('rethrows unexpected failures and undefined inventory', () => {
    expect(() => visibleToolInventory({ getAll: () => { throw new Error('boom'); } })).toThrow('boom');
    expect(() => visibleToolInventory({})).toThrow('host exposes no tool inventory');
    expect(() => visibleToolInventory({ getAll: () => undefined } as never)).toThrow('host exposes no tool inventory');
  });
});