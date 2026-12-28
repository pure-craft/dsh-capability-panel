import { describe, expect, it, vi } from 'vitest';
import { createSnapshotStore } from '../../src/client/snapshot-store.js';

describe('createSnapshotStore', () => {
  it('returns reference-stable snapshots and notifies subscribers on set', () => {
    const initial = { open: false, count: 0 };
    const store = createSnapshotStore(initial);
    expect(store.getSnapshot()).toBe(initial);
    const seen: number[] = [];
    const unsubscribe = store.subscribe(() => { seen.push(store.getSnapshot().count); });
    const next = { open: true, count: 1 };
    store.set(next);
    expect(store.getSnapshot()).toBe(next);
    expect(seen).toEqual([1]);
    unsubscribe();
    store.set({ open: false, count: 2 });
    expect(seen).toEqual([1]);
  });

  it('supports multiple independent subscribers', () => {
    const store = createSnapshotStore(0);
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = store.subscribe(first);
    const offSecond = store.subscribe(second);
    store.set(1);
    offFirst();
    store.set(2);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    offSecond();
  });
});