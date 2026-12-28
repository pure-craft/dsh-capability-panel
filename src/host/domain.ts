/**
 * Minimal structural view of DSH's public `ctx.storageDomain` service and the
 * `defineDomain`/`domainTable` declaration shape. Kept type-only so the plugin
 * ships no extra runtime package dependency; the object literals passed to
 * `open()` match `defineDomain({...})` field-for-field.
 */
export interface DomainTableLike<V = unknown> {
  get(key: string): V | undefined;
  entries(): IterableIterator<[string, V]>;
  keys(): IterableIterator<string>;
  readonly size: number;
  put(key: string, value: V): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteMany(keys: readonly string[]): Promise<number>;
}

export interface DomainHandleLike {
  readonly global: { get(): unknown; set(value: unknown): Promise<void> };
  table<T = unknown>(name: string): DomainTableLike<T>;
  close(): Promise<void>;
}

export interface DomainSpecLike {
  readonly name: string;
  readonly version: number;
  readonly layout?: 'single' | 'per-record';
  readonly invalidRecords?: 'backup-and-skip';
  readonly global?: { readonly schema: unknown; readonly initial: unknown };
  readonly tables: Record<string, { readonly valueSchema: unknown }>;
}

export interface DomainFacilityLike {
  open(spec: DomainSpecLike): Promise<DomainHandleLike>;
}

export function domainFacility(ctx: { get(name: string, strict?: boolean): unknown }): DomainFacilityLike | undefined {
  const facility = ctx.get('storageDomain', false);
  if (facility === null || typeof facility !== 'object') return undefined;
  return typeof (facility as Partial<DomainFacilityLike>).open === 'function'
    ? facility as DomainFacilityLike
    : undefined;
}