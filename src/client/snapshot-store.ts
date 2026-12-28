/**
 * A tiny reference-stable external store for `useSyncExternalStore`.
 * The plugin cannot runtime-import a Harness Client package, so this local
 * implementation replaces the previous shared client-store dependency.
 */
export interface SnapshotStore<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
  set(next: T): void;
}

export function createSnapshotStore<T>(initial: T): SnapshotStore<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next) {
      state = next;
      for (const listener of listeners) listener();
    },
  };
}