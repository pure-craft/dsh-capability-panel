/**
 * Browser half: a toolbar button in the composer trailing row, and the panel
 * it opens. The trigger keeps ContextMeter's chrome (28×28 ghost button,
 * pill radius, hover wash, 14px sliders glyph, host Tooltip 200ms); the panel
 * is an owner-controlled anchored surface with outside-dismiss, Escape close
 * and initial focus on the filter input.
 *
 * Component strategy: interactive controls come from the DSH exported UI
 * package (`@deepseek-ai/dsh-client-ui-primitives/client`) — Switch, Input,
 * SegmentedTabs, Tooltip and Menu — so the panel shares the host's design
 * system and theme behavior. Disclosures and the anchored surface are small
 * local wrappers over native semantics because the host exposes no matching
 * primitive for those shapes.
 *
 * Information architecture: three sections become tabs (a 320px-wide stacked
 * list forced scrolling past whole sections to reach the next). The filter
 * query narrows the active tab only, matching the settings panel: tabs stay
 * available while searching, and every visible row expands so the text it
 * matched on shows without a second click.
 *
 * Colors/typography come from the host's `--dsw-*` design tokens with hex
 * fallbacks so the panel never renders unstyled while a token is absent;
 * chips tint via color-mix on the same tokens, so dark mode stays free.
 */
import type { CliExposureEntry, McpServerEntry, SkillEntry, SkillLoadState, ToolEntry } from '../contract.js';
import { subscribe, getSnapshot, toggle, close, refresh, reportActionError, reset, setCapability } from './store.js';
import { filterPayload } from './filter.js';
import { MCP_TOOL_ROOT_CLASS, ROW_HEADER_CLASS, ROW_ROOT_CLASS, resolveDisclosure } from './disclosure.js';
import { leadingFor, leadingStatic } from './disclosure-row.js';
import { LOCALE_NS, registerLocale } from './locale.js';
import type { LocaleService } from './locale.js';
import { PANEL_CSS, TOK } from './styles.js';
import { capabilitySwitch } from './switch.js';
import { CapabilityPage } from './capability-page.js';
import { resetPresetTools } from './preset-store.js';
import { openPreviewResource } from './preview.js';
import { InsightsSection, INSIGHTS_CSS } from './insights.js';
import { insightsText } from './insights-locale.js';
import { parseInsightsPayload } from '../insights-wire.js';
import { cliCallCount, cliUsageFromInsights, cliUsageUrl, type CliUsageView } from './insights-model.js';

const ROUTE = '/api/capability-panel';

/** The plugin's issue tracker, surfaced as the panel foot's feedback link. */
const FEEDBACK_URL = 'https://github.com/pure-craft/dsh-capability-panel/issues';

// React comes through the module loader's `require`, which resolves the HOST's
// copy — the runtime calls `apply(ctx, config)`, never `apply(ctx, react)`.
// tsdown keeps this import external so no second React instance is bundled.
import * as React from 'react';
// Interactive controls come from the DSH exported UI package; local icons stay
// on the host token set and require no extra dependencies.
import { Input, SegmentedTabs, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { Collapsible } from './collapsible.js';
import { AnchoredPopover } from './popover.js';
import {
  IconSliders,
  IconFolderClose,
  IconPlus,
  IconSearch,
  IconRefresh,
  IconPanelLeft,
} from './icons.js';
// The host glyph each kind of row leads with: skills, tools, and extension
// servers. See row-icon.ts for the host surfaces each name comes from.
import { cliRowIcon, serverRowIcon, skillRowIcon, toolRowIcon } from './row-icon.js';

interface SlotContext {
  readonly slots: {
    inject(name: string, callback: () => (() => void) | void): void;
    register(spec: Record<string, unknown>, component: unknown): () => void;
  };
  /** Cordis lifecycle/event verb, on the dynamic facade's whitelist. */
  on(event: 'connection/reset', listener: () => void): void;
  effect(factory: () => (() => void) | void, label?: string): void;
  /**
   * The host's locale runtime (dsh-client-locale), a hard inject like every
   * shipped UI bundle: dictionaries register into it, and its revision
   * observable re-renders the panel on a language switch.
   */
  readonly locale: LocaleService;
  /**
   * The optional-service channel. One row action needs the Host's right-sidebar
   * navigation, and `inject` gates plugin ACTIVATION in cordis — declaring a
   * service an older Host does not provide would park this panel instead of
   * losing that one action. `get` performs the lookup without a declaration.
   */
  get(name: string): unknown;
}

interface DockProps {
  readonly sessionId?: string;
  /** InputZone owner prop: the live input snapshot (we only read the draft). */
  readonly input?: { readonly draft?: string };
  /**
   * Standard prop published by ui-conversation's input kit: a selector hook
   * over the live input state. Reading `draft` through it subscribes this
   * component — cheap here because the composer cannot be focused while the
   * popover is open, so the draft is still when the read matters.
   */
  readonly useInput?: <T>(selector: (state: { readonly draft: string }) => T) => T;
  /**
   * Standard prop published by ui-conversation's input kit. The panel only
   * fills the draft — submitting stays with the user (Enter / send button).
   */
  readonly inputActions?: {
    setDraft(text: string): void;
  };
}

/** The host's React, typed loosely because its identity must stay the host's. */
type ReactLike = {
  createElement(this: void, type: unknown, props?: unknown, ...children: unknown[]): unknown;
  useState<T>(initial: T): [T, (next: T | ((prev: T) => T)) => void];
  useRef<T>(initial: T): { current: T };
  useSyncExternalStore<T>(subscribe: (cb: () => void) => () => void, get: () => T): T;
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
};

/**
 * Order by how much the reader needs to act on it: what fell out of context
 * first, then what is in it, then the rest.
 */
const STATE_ORDER: Record<SkillLoadState, number> = { evicted: 0, pruned: 1, loaded: 2, unloaded: 3 };

function sortSkills(skills: readonly SkillEntry[]): SkillEntry[] {
  return [...skills].sort(
    (a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.name.localeCompare(b.name),
  );
}

export function apply(ctx: SlotContext): void {
  const react = React as unknown as ReactLike;
  const h = react.createElement;

  // Panel copy follows the host's language switch: dictionaries register into
  // the shared locale runtime, and `t` reads the active locale per call.
  ctx.effect(() => registerLocale(ctx.locale), 'capability-panel: dictionaries');
  const t = ctx.locale.bind(LOCALE_NS);
  // uSES channel over the locale revision: a language switch re-renders the
  // panel even though `t` itself is a stable reference.
  const subscribeLocale = (fn: () => void): (() => void) => ctx.locale.subscribe(fn);
  const getLocaleSnapshot = (): { readonly active: string; readonly revision: number } => ctx.locale.getSnapshot();

  // A host restart drops every fact the panel shows; ui-skill clears its
  // caches on the same event. The store's reset also invalidates in-flight
  // answers from the dead connection.
  ctx.on('connection/reset', () => {
    reset();
    resetPresetTools();
  });

  // Pseudo-class states can't be expressed inline: one small stylesheet for
  // hover, focus-visible, enter/exit animation, the tabs skin, collapsible
  // height animation, and row-level content-visibility. Colors stay on the
  // same --dsw-* tokens the inline styles use. Lifecycle follows the
  // workspace rule: ctx.effect + data-plugin tag, so HMR/unload removes it
  // and a fresh apply can update the content.
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {};
    const style = document.createElement('style');
    style.dataset.plugin = 'dsh-capability-panel';
    style.textContent = PANEL_CSS + INSIGHTS_CSS;
    document.head.appendChild(style);
    return () => { style.remove(); };
  }, 'capability-panel: stylesheet');

  /** The trigger's mark: the host's sliders artwork, the same family its own
   *  option popovers wear (ui-workspace draws the two-row sibling). The panel
   *  is a set of per-session switches, and the glyph it replaced — the host's
   *  context-injection box — read as one more box-with-an-arrow. */
  const slidersIcon = (size: number) => h(IconSliders, { size });

  /** Magnifier sitting inside the filter input. */
  const searchIcon = (size: number) => h(IconSearch, { size });

  /** Plus: the row action adds the skill's slash command to the composer draft.
   *  The host uses this glyph for "add" everywhere (model, workspace, task), and
   *  unlike the send arrow it makes no promise that anything is submitted. */
  const insertIcon = (size: number) => h(IconPlus, { size });

  /** Circular arrows: pull a declared-but-offline server's connection up now. */
  const reconnectIcon = (size: number) => h(IconRefresh, { size });

  /** Panel mark: the destination of the row action, so it wears the glyph both
   *  host sidebars draw for the side panel (ui-sidebar-right's expand/collapse).
   *  The arrow it replaced (↗) meant "open elsewhere" and sat beside a second
   *  arrow. */
  const previewIcon = (size: number) => h(IconPanelLeft, { size });

  /** The GitHub mark. Not in the host icon set (brand logos are not shipped
   *  there), so this one path is inlined for the feedback link's recognizability. */
  const githubIcon = (size: number) => h(
    'svg',
    { width: size, height: size, viewBox: '0 0 1024 1024', fill: 'currentColor', 'aria-hidden': true },
    h('path', { d: 'M511.6 76.3C264.3 76.2 64 276.4 64 523.5 64 718.9 189.3 885 363.8 946c23.5 5.9 19.9-10.8 19.9-22.2v-77.5c-135.7 15.9-141.2-73.9-150.3-88.9C215 726 171.5 718 184.5 703c30.9-15.9 62.4 4 98.9 57.9 26.4 39.1 77.9 32.5 104 26 5.7-23.5 17.9-44.5 34.7-60.8-140.6-25.2-199.2-111-199.2-213 0-49.5 16.3-95 48.3-131.7-20.4-60.5 1.9-112.3 4.9-120 58.1-5.2 118.5 41.6 123.2 45.3 33-8.9 70.7-13.6 112.9-13.6 42.4 0 80.2 4.9 113.5 13.9 11.3-8.6 67.3-48.8 121.3-43.9 2.9 7.7 24.7 58.3 5.5 118 32.4 36.8 48.9 82.7 48.9 132.3 0 102.2-59 188.1-200 212.9 23.5 23.2 38.1 55.4 38.1 91v112.5c0.8 9 0 17.9 15 17.9 177.1-59.7 304.6-227 304.6-424.1 0-247.2-200.4-447.3-447.5-447.3z' }),
  );

  // The sidebar owns navigation, labels, selected state and icon sizing.
  // Keep this entry available so a hidden composer shortcut can be restored.
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id: 'capability-panel-insights', order: 21, label: () => t('preset.nav') },
      (props: { size: number }) => h(IconSliders, { size: props.size }),
    ),
  );
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      { name: 'main', key: 'capability-panel-insights' },
      () => h(CapabilityPage, { t, subscribeLocale, getLocaleSnapshot }),
    ),
  );

  ctx.slots.inject('conversation.input.right', () =>
    ctx.slots.register({ name: 'conversation.input.right', id: 'capability-panel', order: 1000 }, (props: DockProps) => {
      const snap = react.useSyncExternalStore(subscribe, getSnapshot);
      // Subscribed for the re-render, not the value: `t` reads the active
      // locale at call time, so a revision bump is all the panel needs.
      react.useSyncExternalStore(subscribeLocale, getLocaleSnapshot);
      // Per-row detail expansion, keyed so a reordered list keeps each row's
      // state. While a filter query is active every visible row is forced
      // open so the text it matched on shows without a second click.
      const [expanded, setExpanded] = react.useState<Record<string, boolean>>({});
      const [query, setQuery] = react.useState('');
      const [tab, setTab] = react.useState('skills');
      const [showInsights, setShowInsights] = react.useState(false);
      react.useEffect(() => { setShowInsights(false); }, [props.sessionId]);
      // Which server is mid-reconnect: its button spins and disables until the
      // request settles, so a click reads as "starting" not "nothing happened".
      const [reconnecting, setReconnecting] = react.useState<string | null>(null);
      const [cliUsage, setCliUsage] = react.useState<{
        readonly key: string;
        readonly loading: boolean;
        readonly error: boolean;
        readonly usage: CliUsageView | null;
      } | null>(null);
      const sessionId = props.sessionId ?? null;

      // Refetch when the panel opens rather than polling: the answer is only
      // interesting while someone is looking at it.
      react.useEffect(() => {
        if (snap.open) void refresh(sessionId);
      }, [snap.open, sessionId]);

      // The store owns the open flag (it outlives this component); the
      // Popover is controlled by it and reports its own dismissal intents
      // (outside press, Escape) back through this sync.
      const syncOpen = (open: boolean) => {
        const current = getSnapshot().open;
        if (open && !current) toggle();
        else if (!open && current) close();
      };

      // One canonical query drives matching, clear affordance, Escape, and the
      // filtered layout. The old split (`trim()` here, raw query elsewhere)
      // made a spaces-only value look simultaneously filtered and unfiltered.
      const normalizedQuery = query.trim();
      const filtering = normalizedQuery !== '';
      const payload = snap.payload;
      const presetId = payload?.presetId;
      const cliUsageWanted = snap.open && !showInsights && tab === 'cli' && sessionId !== null && payload !== null;
      const cliUsageKey = `${sessionId ?? ''}:${presetId ?? ''}`;
      react.useEffect(() => {
        if (!cliUsageWanted || sessionId === null) return;
        let cancelled = false;
        setCliUsage({ key: cliUsageKey, loading: true, error: false, usage: null });
        void fetch(cliUsageUrl(sessionId, presetId), { credentials: 'same-origin' })
          .then(async (response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return parseInsightsPayload(await response.json());
          })
          .then((data) => {
            if (!cancelled) {
              setCliUsage({ key: cliUsageKey, loading: false, error: false, usage: cliUsageFromInsights(data, presetId) });
            }
          })
          .catch(() => {
            if (!cancelled) setCliUsage({ key: cliUsageKey, loading: false, error: true, usage: null });
          });
        return () => { cancelled = true; };
      }, [cliUsageWanted, cliUsageKey, sessionId, presetId]);
      const cliUsageEntry = cliUsage !== null && cliUsage.key === cliUsageKey ? cliUsage : null;
      const skillSourceLabel = (skill: SkillEntry): string => {
        const key = `source.${skill.source}`;
        const translated = t(key);
        return translated === key ? skill.source : translated;
      };
      const openSourceFolder = (source: string) => {
        if (sessionId === null) return;
        void fetch(`${ROUTE}/open-folder`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, source }),
        }).then(async (response) => {
          if (!response.ok) {
            const detail = await response.text();
            console.warn(`[capability-panel] cannot open source folder (${response.status}): ${detail}`);
          }
        }).catch((error: unknown) => {
          console.warn('[capability-panel] open source folder request failed', error);
        });
      };
      /**
       * Pull a declared-but-offline server's connection up, then refresh:
       * registration lands asynchronously, and the registry's tools/change
       * broadcast is what re-applies this session's stored positions.
       */
      const reconnectServer = (server: string) => {
        if (reconnecting !== null) return;
        setReconnecting(server);
        void fetch(`${ROUTE}/reconnect`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ server }),
        }).then(async (response) => {
          if (!response.ok) {
            const detail = await response.text();
            console.warn(`[capability-panel] reconnect failed (${response.status}): ${detail}`);
            reportActionError(t('action.reload.failed', { name: server, error: `HTTP ${response.status}` }));
          }
          await refresh(sessionId);
        }).catch((error: unknown) => {
          console.warn('[capability-panel] reconnect request failed', error);
          reportActionError(t('action.reload.failed', { name: server, error: error instanceof Error ? error.message : String(error) }));
        }).finally(() => {
          // The restart only kicks the connection attempt; the tools land a
          // few seconds later via the client's own retry. Hold the spinner
          // through a short beat so the state visibly settles rather than
          // snapping back to "not connected" before registration arrives.
          setTimeout(() => { setReconnecting(null); }, 2500);
        });
      };
      /**
       * Middle ellipsis for long path labels: both ends carry the meaning
       * (`~/…` context, the tail directory), the middle is the expendable
       * part. The full path stays in the hover tooltip.
       */
      const ellipsizeMiddle = (text: string, max = 42): string => {
        if (text.length <= max) return text;
        const head = Math.ceil((max - 1) / 2);
        const tail = Math.floor((max - 1) / 2);
        return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
      };
      /**
       * Section header for a source group, rendered as a labeled rule:
       * `── 📁 ~/.agents/skills (4) ────────────`. Label rule: preset-bundled
       * entries name their preset; every other group shows its real directory
       * (host-abbreviated `~`/cwd-relative, middle-ellipsized when long), and
       * only groups without a filesystem location fall back to the translated
       * source name. `groupKey` is the grouping identity; `rawSource` is what
       * the open-folder route resolves by — except `path:<root>` groups, whose
       * key IS the raw discovery root: sending it lets the route open exactly
       * this directory (re-validated against a fresh listing) instead of the
       * first skill that happens to share the group's coarse runtime source.
       */
      const sourceSectionHeader = (groupKey: string, rawSource: string, count: number, first: boolean, path?: string, openable = false) => {
        const label = groupKey.startsWith('preset:')
          ? groupKey.slice(7)
          : path !== undefined
            ? ellipsizeMiddle(path)
            : groupKey === 'host' ? t('source.host') : skillSourceLabel({ source: groupKey } as SkillEntry);
        const openKey = groupKey.startsWith('path:') ? groupKey : rawSource;
        const rule = (grow: boolean) => h('span', {
          style: grow
            ? { flex: '1', height: '1px', background: TOK.borderStrong }
            : { flex: 'none', width: '16px', height: '1px', background: TOK.borderStrong },
        });
        return h(
          'div',
          {
            key: `source:${groupKey}`,
            className: 'ci-source-header',
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              margin: first ? '0 0 2px' : '10px 0 2px',
            },
          },
          rule(false),
          h(
            'span',
            {
              style: {
                flex: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontWeight: 500,
                color: TOK.textTertiary,
                fontVariantNumeric: 'tabular-nums',
                cursor: openable ? 'pointer' : 'default',
              },
              title: openable ? t('source.openFolder', { source: path ?? label }) : undefined,
              onClick: openable ? () => { openSourceFolder(openKey); } : undefined,
            },
            openable
              ? h(
                  'span',
                  {
                    className: 'ci-folder-icon',
                    style: {
                      display: 'inline-grid',
                      placeItems: 'center',
                      opacity: 0,
                      transition: 'opacity 0.15s',
                    },
                  },
                  // The host's own folder glyph — the same set every shipped
                  // surface draws from, so it follows theme and density for free.
                  h(IconFolderClose, { size: 14 }),
                )
              : null,
            `${label} (${count})`,
          ),
          rule(true),
        );
      };
      /** Group items by source, preserving order within each group. */
      const groupBySource = <T>(items: readonly T[], getSource: (item: T) => string): [string, T[]][] => {
        const groups = new Map<string, T[]>();
        const order: string[] = [];
        for (const item of items) {
          const source = getSource(item);
          const bucket = groups.get(source);
          if (bucket) bucket.push(item);
          else { groups.set(source, [item]); order.push(source); }
        }
        return order.map((source) => [source, groups.get(source)!]);
      };
      const view = payload === null ? null : filterPayload(payload, normalizedQuery, (skill) => t(`state.${skill.state}`), skillSourceLabel);
      const skills = view === null ? [] : sortSkills(view.skills);
      const mcp = view?.mcp ?? [];
      const systemTools = view?.systemTools ?? [];
      const cliLabel = (entry: CliExposureEntry): string =>
        entry.source === 'plugin' ? (entry.packageName ?? t('cli.pluginProvidedTag')) : t('cli.localTag');
      const allCli = payload?.cli ?? [];
      const cliQuery = normalizedQuery.toLowerCase();
      const cli = !filtering
        ? allCli
        : allCli.filter((entry) => [entry.name, entry.usage, cliLabel(entry)].some((field) => field.toLowerCase().includes(cliQuery)));
      const blocked = payload?.blocked ?? {};
      const totals = {
        skills: payload?.skills.length ?? 0,
        cli: allCli.length,
        mcp: payload?.mcp.length ?? 0,
        systemTools: payload?.systemTools.length ?? 0,
      };
      const activeKind: 'skills' | 'cli' | 'mcp' | 'system' =
        tab === 'cli' ? 'cli' : tab === 'mcp' ? 'mcp' : tab === 'system' ? 'system' : 'skills';
      const shownTotals = { skills: skills.length, cli: cli.length, mcp: mcp.length, system: systemTools.length };
      const totalTotals = { skills: totals.skills, cli: totals.cli, mcp: totals.mcp, system: totals.systemTools };

      const setOpen = (key: string, open: boolean) => {
        setExpanded((prev) => ({ ...prev, [key]: open }));
      };

      /**
       * Stable pill geometry for every skill state: green means loaded, blue
       * means pruned (head/tail still visible), neutral means unloaded, amber
       * means evicted, and the independent red pill records blocked attempts
       * after a capability was disabled.
       */
      const chip = (text: string, color: string) =>
        h(
          'span',
          {
            style: {
              flex: '0 0 auto',
              fontSize: '11px',
              lineHeight: '16px',
              padding: '1px 7px',
              borderRadius: '999px',
              color,
              background: `color-mix(in srgb, ${color} 14%, transparent)`,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            },
          },
          text,
        );

      // A blocked attempt is the strongest signal a toggle gives: the agent
      // still reached for the capability after the user turned it off.
      const blockedChip = (count: number) => (count > 0 ? chip(t('blocked.count', { count }), TOK.error) : null);
      const cliUsageChip = (name: string) => {
        if (cliUsageEntry === null || cliUsageEntry.usage === null) return null;
        const count = cliCallCount(cliUsageEntry.usage, name);
        if (count === null) return chip(t('cli.callsUnknown'), TOK.textTertiary);
        return chip(t('cli.calls', { count }), count > 0 ? TOK.info : TOK.textTertiary);
      };

      const metaText = (text: string) =>
        h(
          'span',
          {
            style: {
              flex: '0 0 auto',
              fontSize: '11px',
              color: TOK.textTertiary,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            },
          },
          text,
        );

      // Skill state always occupies the same pill-shaped visual slot. Color,
      // not geometry, communicates meaning: loaded is green, pruned is the
      // informational blue of a partially visible result, unloaded stays
      // neutral, and evicted is amber because it may need attention.
      const stateMeta = (skill: SkillEntry) => {
        const text = t(`state.${skill.state}`) + (skill.loadCount > 1 ? ` ×${skill.loadCount}` : '');
        const color =
          skill.state === 'loaded'
            ? TOK.success
            : skill.state === 'pruned'
              ? TOK.info
              : skill.state === 'evicted'
                ? TOK.warn
                : TOK.textTertiary;
        return chip(text, color);
      };

      // The cell reserves phone layout space only. touchTarget attaches the
      // 44px hit-area pseudo-element to the actual host Switch button, so a
      // tap beside the unchanged capsule activates that same control once.
      const switchControl = (kind: 'skill' | 'mcp-server' | 'mcp-tool' | 'system-tool', name: string, enabled: boolean) =>
        h(
          'span',
          { className: 'ci-switch-cell' },
          capabilitySwitch({
            checked: enabled,
            touchTarget: true,
            disabled: sessionId === null,
            busy: snap.loading,
            label: t(enabled ? 'action.disable' : 'action.enable', { name }),
            onCheckedChange: (checked) => {
              if (sessionId !== null) void setCapability(sessionId, kind, name, checked);
            },
          }),
        );

      const nameText = (text: string, sourceLabel?: string) =>
        h(
          'span',
          {
            className: 'ci-name',
            style: {
              flex: '1 1 auto',
              wordBreak: 'break-all',
              color: TOK.textPrimary,
              fontWeight: 500,
            },
          },
          text,
          sourceLabel !== undefined
            ? h(
                'span',
                {
                  style: {
                    color: TOK.textTertiary,
                    fontWeight: 400,
                    fontSize: '11px',
                    marginLeft: '2px',
                  },
                },
                `· ${sourceLabel}`,
              )
            : null,
        );

      /** The trigger's accessible name, localized with its subject. */
      const disclosureAria = (
        subject: string,
        detailKey: 'detail.description' | 'detail.tools',
        disclosure: { open: boolean; disabled: boolean },
      ) => {
        const detail = t(detailKey);
        if (disclosure.disabled) return t('disclosure.pinned', { subject, detail });
        return disclosure.open
          ? t('disclosure.collapse', { subject, detail })
          : t('disclosure.expand', { subject, detail });
      };

      /**
       * Shared disclosure row for Skills, MCP tools, and System tools. The
       * trigger owns only chevron + label; trailing actions remain independent
       * buttons and never toggle the description.
       */
      const disclosureRow = (
        key: string,
        enabled: boolean,
        label: string,
        description: string | undefined,
        actions: readonly unknown[],
        className = ROW_ROOT_CLASS,
        sourceLabel?: string,
        // `unknown`, like `iconAction` below: this file's `h` is untyped.
        rowIcon?: unknown,
      ) => {
        const hasDescription = description !== undefined && description !== '';
        const disclosure = resolveDisclosure(expanded[key] === true, filtering);
        const ariaLabel = disclosureAria(label, 'detail.description', disclosure);
        if (!hasDescription) {
          return h(
            'div',
            {
              key,
              className,
              style: { opacity: enabled ? 1 : 0.55 },
            },
            h(
              'div',
              { className: ROW_HEADER_CLASS },
              rowIcon === undefined
                ? h('span', { style: { width: '18px', flex: 'none' } })
                : leadingStatic(rowIcon as React.ReactNode),
              nameText(label, sourceLabel),
              ...actions,
            ),
          );
        }
        return h(
          Collapsible.Root,
          {
            key,
            open: disclosure.open,
            onOpenChange: (open: boolean) => { setOpen(key, open); },
            className,
            style: { opacity: enabled ? 1 : 0.55 },
          },
          h(
            'div',
            { className: ROW_HEADER_CLASS },
            h(
              Collapsible.Trigger,
              {
                className: 'ci-disclosure-trigger',
                disabled: disclosure.disabled,
                'aria-label': ariaLabel,
              },
              leadingFor(rowIcon as React.ReactNode | undefined, disclosure.open),
              nameText(label, sourceLabel),
            ),
            ...actions,
          ),
          h(
            Collapsible.Panel,
            { className: 'ci-collapse' },
            h('div', { className: 'ci-description' }, description),
          ),
        );
      };

      /**
       * Put a skill's slash command into the composer — never auto-submit:
       * whether to send is the user's call (Enter). A non-empty draft is
       * appended to, never replaced. Works for disabled skills too: the
       * disable shadow keeps userInvocable: true by design.
       *
       * The draft comes from the live input-state selector: the old
       * `props.input` snapshot is gone in newer hosts, and reading a stale
       * snapshot would REPLACE the user's draft instead of appending.
       */
      const composerDraft = props.useInput === undefined ? (props.input?.draft ?? '') : props.useInput((state) => state.draft);
      const insertCommand = (name: string) => {
        const actions = props.inputActions;
        if (actions === undefined) return;
        const draft = composerDraft;
        actions.setDraft(draft.trim() === '' ? `/${name} ` : `${draft} /${name} `);
        close();
      };

      /**
       * The row's hover-revealed action slot. `.ci-row-head .ci-send` keeps it
       * invisible until the row is hovered or focused, so a row of controls stays
       * quiet until the pointer is on it; both row actions share that slot and
       * its 20×20 ghost chrome.
       *
       * The button carries `aria-label` only, no `title`: the host's own controls
       * show a delayed `Tooltip` rather than the browser's instant native one,
       * and the sibling action in this same slot has never had a title.
       */
      const iconAction = (label: string, icon: unknown, onClick: () => void, disabled = false) =>
        h(
          'button',
          {
            type: 'button',
            className: 'ci-iconbtn ci-send',
            'aria-label': label,
            disabled,
            onClick,
            style: {
              display: 'grid',
              placeItems: 'center',
              width: '20px',
              height: '20px',
              padding: 0,
              border: 'none',
              borderRadius: '999px',
              background: 'transparent',
              color: TOK.textTertiary,
              cursor: disabled ? 'not-allowed' : 'pointer',
              flex: 'none',
              font: 'inherit',
            },
          },
          icon,
        );

      const insertButton = (name: string) =>
        iconAction(t('action.insert', { name }), insertIcon(12), () => { insertCommand(name); }, props.inputActions === undefined);

      /**
       * Show this skill's instruction file where the Host's own skill references
       * show it: the right-sidebar preview, which renders its Markdown. The
       * panel offers this whenever the row carries an address, which the Host
       * computes from the skill's instruction file — a skill the runtime
       * registered in memory has no file, and a Host predating the addressing
       * grammar cannot name one, and both ship no address at all. The sidebar
       * service itself is looked up on click, not here: see `preview.ts`.
       */
      const previewButton = (skill: SkillEntry) => {
        const address = skill.fileAddress;
        if (address === undefined) return null;
        return iconAction(
          t('action.preview', { name: skill.name }),
          previewIcon(12),
          () => { openPreviewResource(ctx, address); },
        );
      };

      const skillRow = (skill: SkillEntry) =>
        disclosureRow(`skill:${skill.name}`, skill.enabled, skill.name, skill.description, [
          stateMeta(skill),
          previewButton(skill),
          insertButton(skill.name),
          blockedChip(blocked[skill.name] ?? 0),
          switchControl('skill', skill.name, skill.enabled),
        ], ROW_ROOT_CLASS, undefined, skillRowIcon());

      const mcpToolRow = (tool: McpServerEntry['tools'][number], serverEnabled: boolean) =>
        disclosureRow(`mcp-tool:${tool.name}`, tool.enabled, tool.label, tool.description, [
          blockedChip(blocked[tool.name] ?? 0),
          serverEnabled ? switchControl('mcp-tool', tool.name, tool.enabled) : null,
        ], MCP_TOOL_ROOT_CLASS, undefined, toolRowIcon());

      const serverRow = (server: McpServerEntry) => {
        const serverBlocked = server.tools.reduce((sum, tool) => sum + (blocked[tool.name] ?? 0), 0);
        const key = `mcp:${server.server}`;
        const disclosure = resolveDisclosure(expanded[key] === true, filtering);
        const ariaLabel = disclosureAria(server.server, 'detail.tools', disclosure);
        // The server root owns state and the panel; only its header owns hover
        // feedback, so nested tool hover never paints the whole server.
        return h(
          Collapsible.Root,
          {
            key,
            open: disclosure.open,
            onOpenChange: (open: boolean) => { setOpen(key, open); },
            style: { opacity: server.enabled ? 1 : 0.55 },
          },
          h(
            'div',
            { className: ROW_HEADER_CLASS },
            h(
              Collapsible.Trigger,
              {
                className: 'ci-server-trigger',
                disabled: disclosure.disabled,
                'aria-label': ariaLabel,
                style: {
                  display: 'grid',
                  placeItems: 'center',
                  width: '18px',
                  height: '18px',
                  padding: 0,
                  border: 'none',
                  borderRadius: '4px',
                  background: 'transparent',
                  color: TOK.textTertiary,
                  cursor: disclosure.disabled ? 'default' : 'pointer',
                  flex: 'none',
                  font: 'inherit',
                },
              },
              leadingFor(serverRowIcon(), disclosure.open),
            ),
            nameText(server.server),
            server.unavailable === true
              ? // Nothing is registered, so a tool count would be a lie: the
                // listed rows are this session's stored positions, not a
                // roster. Report the state and offer the one action that can
                // still change it.
                h(
                  'span',
                  {
                    className: 'ci-preset-badge',
                    title: t('server.unavailableHint'),
                    style: { flex: 'none' },
                  },
                  t('server.unavailable'),
                )
              : metaText(server.tools.length === 1 ? t('server.tool.one') : t('server.tools', { count: server.tools.length })),
            blockedChip(serverBlocked),
            server.unavailable === true && server.reconnectable === true
              ? h(
                  'button',
                  {
                    type: 'button',
                    // A persistent, bordered state control — not a hover-only
                    // icon — so the row always offers its one honest action.
                    className: `ci-reconnect${reconnecting === server.server ? ' ci-reconnect-busy' : ''}`,
                    disabled: reconnecting !== null,
                    'aria-label': t('action.reload', { name: server.server }),
                    title: reconnecting === server.server
                      ? t('action.reload.ing', { name: server.server })
                      : `${t('action.reload', { name: server.server })}\n${t('action.reloadHint')}`,
                    onClick: () => { reconnectServer(server.server); },
                  },
                  h('span', { className: 'ci-reconnect-glyph', 'aria-hidden': true }, reconnectIcon(14)),
                  t('action.reload.label'),
                )
              : null,
            server.unavailable === true ? null : switchControl('mcp-server', server.server, server.enabled),
          ),
          h(
            Collapsible.Panel,
            { className: 'ci-collapse' },
            h(
              'div',
              {
                style: {
                  marginTop: '2px',
                  marginLeft: '4px',
                  paddingLeft: '8px',
                  borderLeft: `2px solid ${TOK.border}`,
                },
              },
              // One tool per row; each description is a second-level disclosure
              // using the same hover/chevron language as Skills and System tools.
              ...server.tools.map((tool) => mcpToolRow(tool, server.enabled)),
            ),
          ),
        );
      };

      const systemRow = (tool: ToolEntry) =>
        disclosureRow(`sys:${tool.name}`, tool.enabled, tool.label, tool.description, [
          blockedChip(blocked[tool.name] ?? 0),
          // run_code is the reserved Code Mode transport: the registry
          // refuses to restrict it, so no switch.
          tool.reserved === true ? null : switchControl('system-tool', tool.name, tool.enabled),
        ], ROW_ROOT_CLASS, undefined, toolRowIcon());

      const cliRow = (entry: CliExposureEntry) =>
        disclosureRow(
          `cli:${entry.source}:${entry.packageName ?? ''}:${entry.name}`,
          true,
          entry.name,
          entry.usage,
          [cliUsageChip(entry.name)],
          ROW_ROOT_CLASS,
          cliLabel(entry),
          cliRowIcon(),
        );

      const emptyNote = (text: string) =>
        h('div', { key: `empty:${text}`, style: { color: TOK.textTertiary, padding: '8px 2px' } }, text);


      const notices = [
        snap.loading && payload === null
          ? h('div', { key: 'loading', 'aria-live': 'polite', style: { color: TOK.textTertiary, padding: '4px 0' } }, t('status.loading'))
          : null,
        // A transport failure must not be mistaken for an empty catalog.
        snap.error !== null
          ? h(
              'div',
              { key: 'error', 'aria-live': 'polite', style: { color: TOK.error, padding: '4px 0' } },
              t('status.error', { error: snap.error }),
            )
          : null,
        // Partial reads are reported, so a short list is never silently wrong.
        // The host note itself stays English (diagnostic payload, keyed by the
        // raw note); the visible label around it is localized.
        payload?.degraded !== undefined
          ? h(
              'div',
              { key: 'degraded', style: { color: TOK.warn, padding: '2px 0' } },
              ...payload.degraded.map((note) => h('div', { key: note }, t('degraded.item', { note }))),
            )
          : null,
      ];

      // Tabs stay visible while filtering so the query always applies within
      // the active tab and the user can switch tabs without retyping it.
      const tabItems = [
        { value: 'skills' as const, label: `${t('tab.skills')} ${totals.skills}`, id: 'ci-panel-tab-skills', panelId: 'ci-panel-skills' },
        { value: 'mcp' as const, label: `${t('tab.mcp')} ${totals.mcp}`, id: 'ci-panel-tab-mcp', panelId: 'ci-panel-mcp' },
        { value: 'system' as const, label: `${t('tab.system')} ${totals.systemTools}`, id: 'ci-panel-tab-system', panelId: 'ci-panel-system' },
        { value: 'cli' as const, label: `${t('tab.cli')} ${totals.cli}`, id: 'ci-panel-tab-cli', panelId: 'ci-panel-cli' },
      ] as const;
      const skillsBody = skills.length === 0 && payload !== null && !snap.loading
        ? emptyNote(t(filtering ? 'empty.match' : 'empty.skills'))
        : h('div', {}, ...groupBySource(skills, (s) => s.group ?? s.source).flatMap(([groupKey, items], i) => [
            sourceSectionHeader(groupKey, items[0]!.source, items.length, i === 0, items.find((item) => item.path !== undefined)?.path, items.some((item) => item.path !== undefined)),
            ...items.map(skillRow),
          ]));
      const mcpBody = mcp.length === 0 && payload !== null && !snap.loading
        ? emptyNote(t(filtering ? 'empty.match' : 'empty.mcp'))
        : h('div', {}, ...groupBySource(mcp, (s) => s.source === undefined || s.source === 'host' ? 'host' : `preset:${s.source}`).flatMap(([groupKey, items], i) => [
            sourceSectionHeader(groupKey, items[0]!.source ?? 'host', items.length, i === 0, items.find((item) => item.path !== undefined)?.path, true),
            ...items.map(serverRow),
          ]));
      const systemBody = systemTools.length === 0 && payload !== null && !snap.loading
        ? emptyNote(t(filtering ? 'empty.match' : 'empty.system'))
        : h('div', {}, ...systemTools.map(systemRow));
      const cliUsageHint = cli.length === 0 ? null
        : cliUsageEntry === null ? (cliUsageWanted ? t('cli.callsLoading') : null)
        : cliUsageEntry.error ? t('cli.callsUnavailable')
        : cliUsageEntry.usage === null ? (cliUsageEntry.loading ? t('cli.callsLoading') : t('cli.callsUnavailable'))
        : cliUsageEntry.usage.complete ? t('cli.callsHint') : t('cli.callsPartial');
      const cliBody = cli.length === 0 && payload !== null && !snap.loading
        ? emptyNote(t(filtering ? 'empty.match' : payload.cli === undefined ? 'empty.cliUnavailable' : 'empty.cli'))
        : h('div', {},
            ...(cli.length > 0
              ? [
                  h('div', { key: 'cli-hint', style: { marginBottom: cliUsageHint === null ? '4px' : '2px', color: TOK.textTertiary } }, t('cli.exposedHint')),
                  cliUsageHint === null
                    ? null
                    : h('div', { key: 'cli-usage-hint', style: { marginBottom: '4px', color: TOK.textTertiary, fontSize: '11px' } }, cliUsageHint),
                ]
              : []),
            ...cli.map(cliRow));
      const activePanel = tab === 'skills' ? skillsBody : tab === 'cli' ? cliBody : tab === 'mcp' ? mcpBody : systemBody;
      const body = [
        h(
          'div',
          { key: 'tabs', style: { marginTop: '2px' } },
          h('div', { style: { marginBottom: '6px' } },
            h(SegmentedTabs<string>, {
              items: tabItems,
              value: tab,
              label: t('tabs.aria'),
              size: 'sm',
              onChange: (value: string) => { setTab(value); },
            })),
          h('div', { role: 'tabpanel', id: `ci-panel-${tab}`, 'aria-labelledby': `ci-panel-tab-${tab}` }, activePanel),
        ),
      ];

      const trigger = h(
        // The ContextMeter trigger's chrome, verbatim: 28×28, pill radius,
        // secondary label color, hover-only wash.
        Tooltip,
        { label: t('trigger.tooltip'), side: 'top', delayMs: 200, disabled: snap.open },
        h(
          'button',
          {
            type: 'button',
            className: 'ci-trigger',
            'aria-label': t('trigger.tooltip'),
            'aria-haspopup': 'dialog',
            'aria-expanded': snap.open,
            onClick: () => { syncOpen(!snap.open); },
            style: {
              display: 'grid',
              placeItems: 'center',
              width: '28px',
              height: '28px',
              padding: 0,
              border: 'none',
              borderRadius: '999px',
              background: 'transparent',
              color: TOK.textSecondary,
              cursor: 'pointer',
              flex: 'none',
              font: 'inherit',
            },
          },
          slidersIcon(14),
        ),
      );

      return h(
        AnchoredPopover,
        {
          open: snap.open,
          onOpenChange: syncOpen,
          anchor: trigger,
          label: t('panel.aria'),
          className: 'ci-panel',
          style: {
            boxSizing: 'border-box',
            // Width and max height live in `.ci-panel` (styles.ts) so the
            // phone media query can shrink them; an inline value would
            // always win over that rule and keep the panel wider than a
            // phone screen.
            // The host's pinned-footer model (its Menu primitive): the
            // popup is a flex column, content scrolls inside the middle
            // viewport, and the footer is a flex:none row below it so it
            // stays visible no matter how long the list gets.
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            padding: '10px 12px',
            background: TOK.menuBg,
            // 0.1.7's menu surface color is translucent; the host always
            // pairs it with this blur (the HoverCard recipe), otherwise
            // the panel reads as a dirty see-through.
            backdropFilter: TOK.menuBlur,
            color: TOK.textSecondary,
            border: `1px solid ${TOK.menuBorder}`,
            borderRadius: '12px',
            boxShadow: TOK.menuShadow,
            fontFamily: TOK.fontFamily,
            fontSize: '12px',
            lineHeight: '20px',
            cursor: 'default',
          },
        },

              h(
                'div',
                // Full-bleed viewport: the popup's 12px side padding is moved
                // INTO the scroll region, because row hover backgrounds bleed
                // 8px past their container on purpose (`.ci-row-head`'s
                // negative margins) and that room must exist inside the
                // scrolling box — otherwise the bleed becomes a 16px
                // horizontal overflow and the panel grows a sideways
                // scrollbar. overflowX hidden is the belt-and-braces guard:
                // no content in this panel is ever meant to scroll sideways.
                {
                  style: {
                    flex: '1 1 auto',
                    minHeight: 0,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    margin: '0 -12px',
                    padding: '0 12px',
                  },
                },

               showInsights ? h(InsightsSection, { sessionId: props.sessionId, subscribeLocale, getLocaleSnapshot }) : h(React.Fragment, {},
              // Header: the filter is always one keystroke away — opening the
              // panel lands focus in this input (first focusable in the popup),
              // so no toggle stands between the user and narrowing the list.
              h(
                'div',
                { style: { marginBottom: '6px' } },
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
                  h(Input, {
                    icon: searchIcon(14),
                    className: 'ci-filter',
                    value: query,
                    placeholder: t('filter.placeholder'),
                    'aria-label': t('filter.aria'),
                    // Not a credential field: keep password managers and the
                    // spellchecker out of it.
                    autoComplete: 'off',
                    spellCheck: false,
                    name: 'ci-filter',
                    onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setQuery(event.currentTarget.value); },
                    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                      // With a query, Escape clears it and the panel stays
                      // open; empty, it bubbles up and closes the panel.
                      if (event.key !== 'Escape' || !filtering) return;
                      event.stopPropagation();
                      setQuery('');
                    },
                  }),
                  filtering
                    ? h(
                        'button',
                        {
                          type: 'button',
                          onClick: () => { setQuery(''); },
                          className: 'ci-iconbtn',
                          'aria-label': t('filter.clear'),
                          style: {
                            display: 'grid',
                            placeItems: 'center',
                            width: '20px',
                            height: '20px',
                            padding: 0,
                            border: 'none',
                            borderRadius: '999px',
                            background: 'transparent',
                            color: TOK.textTertiary,
                            cursor: 'pointer',
                            flex: 'none',
                            font: 'inherit',
                            fontSize: '14px',
                            lineHeight: 1,
                          },
                        },
                        '×',
                      )
                    : null,
                ),
                filtering
                  ? h(
                      'div',
                      {
                        'aria-live': 'polite',
                        style: { marginTop: '4px', color: TOK.textTertiary, fontVariantNumeric: 'tabular-nums' },
                      },
                      t('filter.count', { shown: shownTotals[activeKind], total: totalTotals[activeKind] }),
                    )
                  : null,
              ),

              ...notices,
              ...body,
              ),
              ),

              // A quiet feedback link at the panel foot: when the honest
              // "no tools registered" state or anything else confuses a user,
              // one click reaches the issue tracker. External, opens in a new
              // tab; rel guards the reverse-tabnabbing vector. The host's own
              // link glyph leads it (right-aligned so it never competes with
              // the list above); label is fully localized via locale keys.
              // Pinned below the scroll viewport with the host Menu's footer
              // recipe: flex:none plus an l2 hairline (l1 is near-invisible on
              // the menu surface).
              h(
                'div',
                {
                  style: {
                    flex: 'none',
                    display: 'flex',
                    justifyContent: 'flex-end',
                    alignItems: 'center',
                    marginTop: '6px',
                    paddingTop: '8px',
                    borderTop: '0.5px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1))',
                  },
                },
                 h('button', {
                  type: 'button', className: 'ci-feedback-link',
                  style: { marginRight: 'auto', border: 'none', background: 'transparent', font: 'inherit', cursor: 'pointer' },
                  onClick: () => { setShowInsights(value => !value); },
                 }, showInsights ? t('preset.nav') : insightsText(ctx.locale.getSnapshot().active, 'title')),
                h('a', {
                  href: FEEDBACK_URL,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'ci-feedback-link',
                  title: t('footer.feedbackHint'),
                },
                  h('span', { className: 'ci-feedback-icon', 'aria-hidden': true }, githubIcon(12)),
                  t('footer.feedback'),
                ),
              ),
      );
    }),
  );
}

export const inject = ['slots', 'locale'];
