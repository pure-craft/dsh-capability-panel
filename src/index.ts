import { createInsightsController } from './host/insights.js';
import { createCliRegistrySource } from './host/cli-registry.js';
import { createCapabilityController } from './host/capabilities.js';
import { registerCliPrompt } from './host/cli.js';
import { registerPresetEnforcement } from './host/preset-enforcement.js';
import { createPresetToolController } from './host/preset-tools.js';
import { createRouteHandler, ROUTE } from './host/route.js';
import { createSessionOverrideStore } from './host/session-overrides.js';
import { createToolkitSettingsAccess } from './host/settings-scope.js';
import { createStatsStore } from './host/stats-store.js';
import { ToolkitSettingsSchema } from './host/settings-schema.js';
import type { HostServices, ToolkitConfigRefs } from './host/types.js';

/**
 * This plugin's Config. Every field is volatile so the Host's Config
 * references update live after `configEditor.edit()`. The plugin owns its own
 * settings page, so apply() disables DSH's auto-generated form for this entry.
 *
 * It MUST be a named export of the module, not a property of `apply`: the
 * loader resolves a module-shaped plugin down to its `apply` function and then
 * reads `Config` off the enclosing module namespace.
 */
export const Config = ToolkitSettingsSchema;

/** Turn off DSH's generic settings form; this plugin renders its own UI. */
function hideAutoSettingsForm(ctx: HostServices): void {
  ctx.inject?.(['settings'], (scope) => {
    const child = scope ?? ctx;
    const settings = child.get?.('settings', false) ?? child.settings;
    if (settings === undefined || typeof settings.configure !== 'function') return;
    const disposer = settings.configure({ auto: false }, ctx.fiber);
    if (typeof child.effect === 'function') {
      child.effect(() => disposer, 'capability-panel: settings form');
    }
  });
}

/** Host composition root: construct stores/controllers and register the route. */
export function apply(ctx: HostServices, config?: ToolkitConfigRefs): void {
  hideAutoSettingsForm(ctx);
  const webServer = ctx.webServer;
  if (webServer === undefined) return;

  const stats = createStatsStore(ctx);
  const blockedCounts = stats.blocked;
  const appendStats = (record: Parameters<typeof stats.append>[0]): void => {
    stats.append(record);
  };
  const capabilities = createCapabilityController(ctx, appendStats);
  // One settings section and write queue for all read-modify-write writers.
  const settingsAccess = createToolkitSettingsAccess(ctx, config);
  registerCliPrompt(ctx, settingsAccess);
  const presetTools = createPresetToolController(ctx, settingsAccess);
  const sessionOverrides = createSessionOverrideStore(settingsAccess);
  registerPresetEnforcement(ctx, capabilities, presetTools, sessionOverrides);
  const cliRegistry = createCliRegistrySource(ctx, settingsAccess);
  const insights = createInsightsController(ctx, Date.now, presetTools, cliRegistry);
  ctx.inject?.(['sessionProjections'], () => { insights.connect(); });
  ctx.effect(() => () => {
    void insights.dispose().catch(() => {});
    void stats.close().catch(() => {});
  }, 'capability-panel: lifecycle');
  const handler = createRouteHandler(ctx, capabilities, stats, blockedCounts, presetTools, sessionOverrides, insights, settingsAccess);

  ctx.effect(
    () => webServer.register({ kind: 'prefix', path: ROUTE, handler }),
    'capability-panel: data route',
  );
}

// Only the route is a hard dependency. Optional services report 503 on preset requests.
export const inject = ['webServer'];