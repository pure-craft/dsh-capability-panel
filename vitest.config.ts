import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // The real primitives client module is browser-module-loader only (it
      // touches `window` and CSS modules at import time). Tests exercise the
      // rendered DOM through semantic stand-ins with the same public API.
      '@deepseek-ai/dsh-client-ui-primitives/client': fileURLToPath(new URL('./tests/client/primitives-stub.ts', import.meta.url)),
    },
  },
  test: {
    // Nested agent worktrees hold parallel copies of this project; only the
    // working tree under test should contribute tests and coverage.
    exclude: [...configDefaults.exclude, '.agents/**'],
    // Per-file DSH_HOME isolation for the append-only stats log (see the file).
    setupFiles: ['tests/setup.ts'],
    coverage: {
      provider: 'v8',
      // Measure every source file, not only the ones some test happens to
      // import: an untested module must report 0%, never vanish from the table.
      all: true,
      include: ['src/**/*.ts'],
      exclude: [
        '.agents/**',
        // Type-only declarations have no runtime to cover.
        'src/contract.ts',
        'src/host/types.ts',
        // The rendering half needs a browser-grade harness: React, Base UI,
        // and the host's primitives all resolve through the page's module
        // loader. Host composition tests validate the real HTTP route, not
        // these client entry points. Delegated pure logic is gated separately;
        // actual host UI interaction still needs browser integration coverage.
        'src/client/index.ts',
        'src/client/preset-section.ts',
      ],
      reporter: ['text', 'html'],
      // Thresholds are declared per glob rather than as one global bar with
      // `perFile`: the two cannot be combined — `perFile` applies the global
      // numbers to every file and a glob entry never overrides them. Grouping
      // this way keeps the same property (no file hides behind a well-covered
      // neighbour) while naming every gated file explicitly.
      thresholds: {
        // Every measured file gates at 100% on all four metrics. An uncovered
        // line or branch is either a missing test or dead code the gate is
        // correctly flagging for deletion — both are actionable, neither is
        // waived.
        'src/{wire,preset-wire,insights-wire,cli-wire,stats,load-state}.ts': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'src/host/*.ts': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'src/client/{store,snapshot-store,preset-filter,preset-store,filter,filter-core,disclosure,disclosure-row,row-icon,switch,locale,styles,icons,preview,insights-model,insights-backfill,insights-locale,insights-styles,cli-model}.ts': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
        'src/index.ts': {
          statements: 100,
          branches: 100,
          functions: 100,
          lines: 100,
        },
      },
    },
  },
});
