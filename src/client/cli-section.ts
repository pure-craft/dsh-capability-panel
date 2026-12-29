import * as React from 'react';
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { CLI_MAX_ENTRIES, CLI_MAX_NAME, CLI_MAX_USAGE } from '../cli-contract.js';
import type { CliConnector, CliDocument, CliEntry, PluginCliEntry } from '../cli-contract.js';
import { CliConflictError, cliConnectorIsOfficial, cliConnectorName, cliEntryUnchanged, filterCliConnectors, filterCliEntries, filterPluginCliEntries, newCliEntryId, pluginCliPresetLabel, requestCliConnectors, requestCliDocument, requestCliPlugins, setCliPreset } from './cli-model.js';
import type { Translate } from './locale.js';
import { TOK } from './styles.js';
import { capabilitySwitch } from './switch.js';

interface CliSectionProps {
  readonly t: Translate;
  readonly active: boolean;
  readonly query: string;
  readonly presetId: string | undefined;
  readonly presetName: string | undefined;
  readonly writable: boolean;
  readonly locale: string;
}

type CliDraft =
  | { kind: 'edit'; baseline?: CliEntry; name: string; usage: string }
  | { kind: 'delete'; baseline: CliEntry };

interface PluginCliProvidedProps {
  readonly entries: readonly PluginCliEntry[];
  readonly localNames: ReadonlySet<string>;
  readonly t: Translate;
}

export function PluginCliProvided({ entries, localNames, t }: PluginCliProvidedProps): React.ReactElement | null {
  if (entries.length === 0) return null;
  return React.createElement('section', { className: 'ci-cli-provided ci-cli-results', 'aria-label': t('cli.pluginProvidedTitle') },
    React.createElement('div', { className: 'ci-cli-provided-head' },
      React.createElement('h4', { className: 'ci-cli-provided-title' }, t('cli.pluginProvidedTitle')),
      React.createElement('span', { className: 'ci-cli-provided-count' }, String(entries.length))),
    React.createElement('p', { className: 'ci-settings-description' }, t('cli.pluginProvidedIntro')),
    React.createElement('ul', { className: 'ci-cli-list' }, ...entries.map((plugin) => React.createElement('li', { key: `${plugin.packageName}:${plugin.name}`, className: 'ci-cli-entry ci-cli-provider-entry' },
      React.createElement('div', { className: 'ci-cli-line' },
        React.createElement('strong', { className: 'ci-cli-name' }, plugin.name),
        React.createElement('span', { className: 'ci-cli-provider-tag' }, t('cli.pluginProvidedTag')),
        localNames.has(plugin.name.toLowerCase())
          ? React.createElement('span', { className: 'ci-cli-provider-tag ci-cli-duplicate-tag' }, t('cli.pluginOverridden'))
          : null),
      React.createElement('div', { className: 'ci-cli-provider-meta' },
        React.createElement('span', { className: 'ci-cli-package' }, plugin.packageName),
        React.createElement('span', null, pluginCliPresetLabel(plugin, t))),
      React.createElement('pre', { className: 'ci-cli-usage', tabIndex: 0 }, plugin.usage)))));
}

export function CliSection({ t, active, query, presetId, presetName, writable, locale }: CliSectionProps): React.ReactElement | null {
  const [document, setDocument] = React.useState<CliDocument | null>(null);
  const [connectors, setConnectors] = React.useState<readonly CliConnector[] | null>(null);
  const [connectorsError, setConnectorsError] = React.useState<string | null>(null);
  const [plugins, setPlugins] = React.useState<readonly PluginCliEntry[] | null>(null);
  const [pluginsError, setPluginsError] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<CliDraft | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const started = React.useRef(false);
  const pending = React.useRef(false);
  const nameInput = React.useRef<HTMLInputElement>(null);
  const addButton = React.useRef<HTMLButtonElement>(null);
  const returnFocus = React.useRef<HTMLButtonElement | null>(null);
  const usageLimitId = React.useId();
  const editing = draft?.kind === 'edit';

  const perform = React.useCallback(async (payload?: CliDocument, closeDraft = false) => {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const next = await requestCliDocument(payload);
      setDocument(next);
      setConflict(false);
      if (payload !== undefined) setSaved(true);
      if (closeDraft) setDraft(null);
      return true;
    } catch (cause) {
      if (cause instanceof CliConflictError) setConflict(true);
      else setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);
  const loadConnectors = React.useCallback(async () => {
    setConnectorsError(null);
    try {
      setConnectors(await requestCliConnectors());
    } catch (cause) {
      setConnectors([]);
      setConnectorsError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);
  const loadPlugins = React.useCallback(async () => {
    setPluginsError(null);
    try {
      setPlugins(await requestCliPlugins());
    } catch (cause) {
      setPlugins([]);
      setPluginsError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);
  React.useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    void perform();
    void loadConnectors();
    void loadPlugins();
  }, [active, perform, loadConnectors, loadPlugins]);
  React.useEffect(() => {
    if (active && editing) nameInput.current?.focus();
  }, [active, editing]);
  React.useEffect(() => {
    if (!active || draft !== null || busy || returnFocus.current === null) return;
    const button = returnFocus.current;
    returnFocus.current = null;
    if (button.isConnected && !button.disabled) button.focus();
    else addButton.current?.focus();
  }, [active, draft, busy]);
  if (!active) return null;

  const entries = document?.entries ?? [];
  const matches = filterCliEntries(entries, query);
  const connectorMatches = connectors === null ? [] : filterCliConnectors(connectors, query, t, locale);
  const pluginMatches = plugins === null ? [] : filterPluginCliEntries(plugins, query);
  const localNames = new Set(entries.map(({ name }) => name.trim().toLowerCase()));
  const noMatches = matches.length === 0 && connectorMatches.length === 0 && pluginMatches.length === 0;
  const locked = !writable || busy || conflict || document === null;
  const changed = draft?.baseline !== undefined && !cliEntryUnchanged(entries, draft.baseline);
  const full = entries.length >= CLI_MAX_ENTRIES;
  const canAdd = !locked && !full && draft === null;
  const usageOverLimit = draft?.kind === 'edit' && draft.usage.length > CLI_MAX_USAGE;
  const usageInvalid = usageOverLimit && draft.usage !== draft.baseline?.usage;
  const write = (next: CliEntry[], closeDraft = false): void => {
    if (!locked && document !== null) void perform({ entries: next, revision: document.revision }, closeDraft);
  };
  const change = (edits: Partial<Pick<Extract<CliDraft, { kind: 'edit' }>, 'name' | 'usage'>>): void => {
    setDraft((previous) => previous?.kind === 'edit' ? { ...previous, ...edits } : previous);
  };
  const submit = (event: React.FormEvent): void => {
    event.preventDefault();
    if (locked || changed || draft?.kind !== 'edit') return;
    const name = draft.name.trim();
    const usage = draft.usage;
    if (!name || !usage.trim() || usageInvalid) return;
    const baseline = draft.baseline;
    if (baseline !== undefined) {
      write(entries.map((entry) => entry.id === baseline.id ? { ...entry, name, usage } : entry), true);
    } else if (!full) {
      const id = newCliEntryId();
      write([...entries, { id, name, usage, presetIds: [] }], true);
    }
  };
  const button = (label: string, onClick: React.MouseEventHandler<HTMLButtonElement>, disabled = false, prefix?: string): React.ReactElement =>
    React.createElement('button', { type: 'button', className: 'ci-cli-button', disabled, onClick, 'aria-label': prefix }, label);

  const editor = draft?.kind === 'edit' ? React.createElement('form', { className: 'ci-cli-form', onSubmit: submit, 'aria-label': t(draft.baseline === undefined ? 'cli.add' : 'cli.edit') },
      React.createElement('label', null, t('cli.name'), React.createElement(Input, {
        ref: nameInput, className: 'ci-cli-input', name: 'cli-name', value: draft.name, required: true, maxLength: CLI_MAX_NAME, disabled: busy,
        spellCheck: false, autoCapitalize: 'none', autoComplete: 'off',
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => { change({ name: event.target.value }); },
      })),
      React.createElement('label', null, t('cli.usage'), React.createElement('textarea', {
        className: 'ci-cli-field', name: 'cli-usage', value: draft.usage, required: true, maxLength: CLI_MAX_USAGE, rows: 5, disabled: busy,
        'aria-describedby': usageLimitId, 'aria-invalid': usageInvalid || undefined,
        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => { change({ usage: event.target.value }); },
      })),
      React.createElement('p', { id: usageLimitId, className: 'ci-settings-description' }, usageOverLimit
        ? t(usageInvalid ? 'cli.usageTooLong' : 'cli.usageLegacy', { count: draft.usage.length, max: CLI_MAX_USAGE })
        : t('cli.usageCount', { count: draft.usage.length, max: CLI_MAX_USAGE })),
      React.createElement('p', { className: 'ci-settings-description' }, t('cli.noSecrets')),
      React.createElement('div', { className: 'ci-cli-line' },
        React.createElement('button', {
          type: 'submit', className: 'ci-cli-button', disabled: locked || changed || (draft.baseline === undefined && full) || !draft.name.trim() || !draft.usage.trim() || usageInvalid,
        }, t('cli.save')),
        changed && !full ? button(t('cli.copy'), () => { setDraft({ kind: 'edit', name: draft.name, usage: draft.usage }); }, locked) : null,
        button(t('cli.cancel'), () => { setDraft(null); }, busy),
      ),
    ) : null;
  const confirmation = draft?.kind === 'delete' ? React.createElement('div', { className: 'ci-cli-form' },
      React.createElement('p', null, t('cli.deleteConfirm', { name: draft.baseline.name })),
      React.createElement('div', { className: 'ci-cli-line' },
        button(t('cli.delete'), () => { write(entries.filter(({ id }) => id !== draft.baseline.id), true); }, locked || changed),
        button(t('cli.cancel'), () => { setDraft(null); }, busy),
      ),
    ) : null;
  const pluginProvided = React.createElement(PluginCliProvided, { entries: pluginMatches, localNames, t });
  const provided = connectors === null || connectorMatches.length === 0
    ? null
    : React.createElement('section', { className: 'ci-cli-provided ci-cli-results', 'aria-label': t('cli.providedTitle') },
        React.createElement('div', { className: 'ci-cli-provided-head' },
          React.createElement('h4', { className: 'ci-cli-provided-title' }, t('cli.providedTitle')),
          React.createElement('span', { className: 'ci-cli-provided-count' }, String(connectorMatches.length))),
        React.createElement('p', { className: 'ci-settings-description' }, t('cli.providedIntro')),
        React.createElement('ul', { className: 'ci-cli-list' }, ...connectorMatches.map((connector) => React.createElement('li', { key: connector.packageName, className: 'ci-cli-entry ci-cli-provider-entry' },
          React.createElement('div', { className: 'ci-cli-line' },
            React.createElement('strong', { className: 'ci-cli-name' }, cliConnectorName(connector, t, locale)),
            React.createElement('span', { className: 'ci-cli-provider-tag' }, cliConnectorIsOfficial(connector.packageName) ? t('cli.providedTag') : t('cli.providedGenericTag')),
            connector.program !== undefined && localNames.has(connector.program.toLowerCase())
              ? React.createElement('span', { className: 'ci-cli-provider-tag ci-cli-duplicate-tag' }, t('cli.providedDuplicate'))
              : null),
          React.createElement('div', { className: 'ci-cli-provider-meta' },
            connector.program === undefined ? null : React.createElement('code', { className: 'ci-cli-program' }, connector.program),
            React.createElement('span', { className: 'ci-cli-package' }, connector.packageName))))));
  const count = query.trim() === '' || document === null || connectors === null || plugins === null
    ? null
    : React.createElement('p', { 'aria-live': 'polite', className: 'ci-settings-description' },
        t('filter.count', { shown: matches.length + connectorMatches.length + pluginMatches.length, total: entries.length + connectors.length + plugins.length }));
  const results = document === null ? null : React.createElement('div', { className: 'ci-cli-results' },
      matches.length === 0 && (query.trim() === '' || noMatches)
        ? React.createElement('p', null, entries.length === 0 ? t('cli.empty') : t('empty.match'))
        : matches.length === 0 ? null : React.createElement('ul', { className: 'ci-cli-list' }, ...matches.map((entry) => React.createElement('li', { key: entry.id, className: 'ci-cli-entry' },
          React.createElement('div', { className: 'ci-cli-line' },
            React.createElement('strong', { className: 'ci-cli-name' }, entry.name),
            presetId === undefined ? null : capabilitySwitch({
              checked: entry.presetIds.includes(presetId),
              disabled: locked || draft !== null,
              busy,
              label: t('cli.enable', { name: entry.name, preset: presetName ?? presetId }),
              onCheckedChange: (checked) => { write(setCliPreset(entries, entry.id, presetId, checked)); },
            }),
          ),
          React.createElement('pre', { className: 'ci-cli-usage', tabIndex: 0 }, entry.usage),
          React.createElement('div', { className: 'ci-cli-line' },
            button(t('cli.edit'), (event) => {
              returnFocus.current = event.currentTarget;
              setDraft({ kind: 'edit', baseline: entry, name: entry.name, usage: entry.usage });
            }, locked || draft !== null, t('cli.editEntry', { name: entry.name })),
            button(t('cli.delete'), () => { setDraft({ kind: 'delete', baseline: entry }); }, locked || draft !== null, t('cli.deleteEntry', { name: entry.name })),
          ),
        ))),
    );

  return React.createElement(
    'section',
    { className: 'ci-cli-section', 'aria-label': t('cli.title'), 'aria-busy': busy },
    React.createElement('div', { className: 'ci-cli-line' },
      React.createElement('h3', { className: 'ci-settings-subtitle' }, t('cli.title')),
      React.createElement('button', {
        ref: addButton, type: 'button', className: 'ci-cli-button', disabled: !canAdd,
        onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
          returnFocus.current = event.currentTarget;
          setDraft({ kind: 'edit', name: '', usage: '' });
        },
      }, t('cli.add')),
    ),
    React.createElement('p', { className: 'ci-settings-description' }, t('cli.intro')),
    presetName === undefined ? null : React.createElement('p', { className: 'ci-settings-description' }, t('cli.scope', { preset: presetName })),
    full ? React.createElement('p', { className: 'ci-settings-note' }, t('cli.limit', { count: CLI_MAX_ENTRIES })) : null,
    busy ? React.createElement('p', { role: 'status' }, t(document === null ? 'status.loading' : 'cli.working')) : null,
    saved ? React.createElement('p', { role: 'status' }, t('cli.saved')) : null,
    error === null ? null : React.createElement('p', { role: 'alert', style: { color: TOK.error } }, t('status.error', { error })),
    conflict ? React.createElement('p', { role: 'alert', style: { color: TOK.error } }, t('cli.conflict')) : null,
    conflict || (document === null && error !== null)
      ? button(t('cli.reload'), () => { void perform(); }, busy)
      : null,
    changed ? React.createElement('p', { role: 'alert', style: { color: TOK.error } }, t(draft?.kind === 'delete' ? 'cli.changedDelete' : 'cli.changed')) : null,
    confirmation,
    count,
    pluginProvided,
    provided,
    pluginsError === null ? null : React.createElement('p', { role: 'status', className: 'ci-settings-description' }, t('cli.pluginProvidedError', { error: pluginsError })),
    connectorsError === null ? null : React.createElement('p', { role: 'status', className: 'ci-settings-description' }, t('cli.providedError', { error: connectorsError })),
    React.createElement('div', { className: 'ci-cli-workspace' }, editor, results),
  );
}
