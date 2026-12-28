import { defineConfig } from 'tsdown';

const packageId = 'dsh-capability-panel';

// DSH uses two different loaders: the host entry is a plain Node ESM module,
// while the browser entry must be a deferred CJS factory registered through
// `window.__ModuleLoader__`. Two separate configs keep an ordinary browser/ESM
// bundle from ever being mistaken for a DSH client module.
export default defineConfig([
  {
    name: packageId,
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    dts: { sourcemap: true },
    sourcemap: true,
    clean: true,
    external: [
      /^@deepseek-ai\//,
      'react',
      'react-dom',
      /^react\//,
      /^react-dom\//,
    ],
  },
  {
    name: `${packageId}/client`,
    entry: { client: 'src/client/index.ts' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    // React must stay external: the __ModuleLoader__ factory resolves it to
    // the host module graph's copy (a bundled React is a second instance and
    // hooks break). Everything else the client needs is local or bundled.
    external: [
      'react',
      'react-dom',
      /^react\//,
      /^react-dom\//,
    ],
    // Visx is browser-only visualization code; DSH's client module loader
    // only provides the host React module graph, so bundle it into client.js.
    noExternal: [/^@visx\//, 'classnames', /^d3-/, '@visx/point'],
    // Some bundled helpers still read NODE_ENV; DSH's browser module runtime
    // does not provide Node's `process` global, so settle it at build time.
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    sourcemap: true,
    // Both entries share the lib directory; cleaning here would delete the
    // lib/index.js the first config just wrote, leaving the plugin without a
    // host entry.
    clean: false,
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(packageId)}, factory: (require) => {`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
  },
]);
