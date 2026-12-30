import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { InsightMode, InsightInventory, InsightsPayload } from '../../src/insights-contract.js';
import { INSIGHT_CATEGORIES } from '../../src/insights-contract.js';
import {
  ALL_MODES, INSIGHT_SUGGESTION_MAX_IDLE, INSIGHT_SUGGESTION_MIN_SESSIONS, insightSuggestions,
} from '../../src/client/insights-model.js';
import { InsightsSuggestions } from '../../src/client/insights.js';
import { INSIGHTS_CSS } from '../../src/client/insights-styles.js';

const mode = (overrides: Partial<InsightMode>): InsightMode => ({
  presetId: 'alpha', label: 'Alpha', available: true, sessions: 6, lastUsed: 100,
  totals: { skills: 0, mcp: 0, tools: 0, cli: 0 },
  usage: { skills: [], mcp: [], tools: [], cli: [] },
  inventory: { skills: [], mcp: [], tools: [], cli: null },
  ...overrides,
});

const payload = (modes: InsightMode[], coverage: Partial<InsightsPayload['coverage']> = {}): InsightsPayload => ({
  scope: 'workspace', range: '30d', cwd: '/workspace', presetId: null,
  coverage: { knownSessions: 6, indexedSessions: 6, complete: true, unknown: false, ...coverage },
  modes, days: [], warnings: [],
});

const usage = (name: string, count: number, removed = false) => ({ name, count, lastUsed: count > 0 ? 100 : null, removed });

const lists = (overrides: Partial<InsightInventory> = {}): InsightInventory => ({
  skills: [], mcp: [], tools: [], cli: null, ...overrides,
});

describe('transparent optimization suggestions', () => {
  it('only evaluates enabled capabilities and returns every idle name, excluding disabled items and CLI', () => {
    const report = insightSuggestions(payload([
      mode({
        presetId: 'idle-mode', label: '闲置模式', sessions: 6,
        inventory: lists({
          skills: ['s-used', 's-zero', 's-never', 's-never', 's-off'],
          mcp: ['m-used', 'm-off', 'm-disabled'],
          tools: ['t-used', 't-zero', 't-idle', 't-disabled'],
          cli: ['c-used', 'c-idle'],
          enabled: {
            skills: ['s-used', 's-zero', 's-never', 's-never'],
            mcp: ['m-used', 'm-off'],
            tools: ['t-used', 't-zero', 't-idle'],
            cli: ['c-used', 'c-idle'],
          },
        }),
        usage: {
          skills: [usage('s-used', 2), usage('s-zero', 0), usage('s-off', 5), usage('historic', 1, true)],
          mcp: [usage('m-used', 1), usage('m-disabled', 4)],
          tools: [usage('t-used', 1), usage('t-disabled', 2)],
          cli: [usage('c-used', 1)],
        },
      }),
      // All enabled capabilities used: evaluated, but produces no suggestion.
      mode({
        presetId: 'no-idle',
        inventory: lists({
          skills: ['disabled-only'], tools: ['used'], cli: ['used-cli'],
          enabled: { skills: [], mcp: [], tools: ['used'], cli: ['used-cli'] },
        }),
        usage: { skills: [], mcp: [], tools: [usage('used', 1)], cli: [usage('used-cli', 1)] },
      }),
      // Below the minimum session gate.
      mode({ presetId: 'few', sessions: INSIGHT_SUGGESTION_MIN_SESSIONS - 1, inventory: lists({ skills: ['unused'] }) }),
      // Unavailable mode or unknown inventory cannot be evaluated.
      mode({ presetId: 'gone', available: false, inventory: lists({ skills: ['unused'] }) }),
      mode({ presetId: 'unknown', inventory: null }),
    ]));

    expect(INSIGHT_SUGGESTION_MIN_SESSIONS).toBe(5);
    expect(report.idleStatus).toBe('ok');
    expect(report.coverage).toEqual({ complete: true, indexedSessions: 6, knownSessions: 6 });
    expect(report.evaluatedModes).toBe(2);
    expect(report.idleCount).toBe(5);
    expect(report.suggestions).toHaveLength(1);
    const suggestion = report.suggestions[0]!;
    expect(suggestion.id).toBe('idle:idle-mode');
    expect(suggestion.kind).toBe('idle');
    expect(suggestion.modeLabel).toBe('闲置模式');
    expect(suggestion.sessions).toBe(6);
    expect(suggestion.availableCount).toBe(8);
    expect(suggestion.idleCount).toBe(5);
    expect(suggestion.idleByCategory).toEqual({ skills: 2, mcp: 1, tools: 2, cli: 0 });
    expect(suggestion.items).toEqual([
      { category: 'skills', name: 's-never' },
      { category: 'skills', name: 's-zero' },
      { category: 'mcp', name: 'm-off' },
      { category: 'tools', name: 't-idle' },
      { category: 'tools', name: 't-zero' },
    ]);
  });

  it('falls back to configured lists when an older host omits enabled state', () => {
    const report = insightSuggestions(payload([
      mode({
        presetId: 'legacy', inventory: lists({ skills: ['s1', 's2'], mcp: ['m1'], tools: ['t1'], cli: ['cli-idle'] }),
        usage: { skills: [usage('s1', 1)], mcp: [], tools: [], cli: [] },
      }),
    ]));
    expect(report.idleStatus).toBe('ok');
    expect(report.suggestions[0]).toMatchObject({
      modeKey: 'legacy', availableCount: 4, idleCount: 3,
      idleByCategory: { skills: 1, mcp: 1, tools: 1, cli: 0 },
    });
  });

  it('sorts idle suggestions by idle count, ratio, sessions, then mode key and caps the list', () => {
    const report = insightSuggestions(payload([
      mode({
        presetId: 'c-count', inventory: lists({ skills: ['a', 'b', 'c', 'u1', 'u2'] }),
        usage: { skills: [usage('u1', 1), usage('u2', 1)], mcp: [], tools: [], cli: [] },
      }),
      mode({ presetId: 'b-ratio', inventory: lists({ skills: ['a', 'b'] }) }),
      mode({
        presetId: 'a-ratio', sessions: 12, inventory: lists({ skills: ['a', 'b', 'u1', 'u2'] }),
        usage: { skills: [usage('u1', 1), usage('u2', 1)], mcp: [], tools: [], cli: [] },
      }),
      mode({
        presetId: 'd-sessions', sessions: 9, inventory: lists({ skills: ['a', 'b', 'u1', 'u2'] }),
        usage: { skills: [usage('u1', 1), usage('u2', 1)], mcp: [], tools: [], cli: [] },
      }),
    ]), ALL_MODES, 'en-US');
    expect(report.suggestions).toHaveLength(INSIGHT_SUGGESTION_MAX_IDLE);
    expect(report.suggestions.map(item => item.modeKey)).toEqual(['c-count', 'b-ratio', 'a-ratio']);

    const tied = insightSuggestions(payload([
      mode({ presetId: 'z-mode', inventory: lists({ skills: ['a', 'b', 'u1', 'u2'] }) }),
      mode({ presetId: 'a-mode', inventory: lists({ skills: ['a', 'b', 'u1', 'u2'] }) }),
    ]), ALL_MODES, 'en-US');
    expect(tied.suggestions.map(item => item.modeKey)).toEqual(['a-mode', 'z-mode']);
  });

  it('labels sample-based results as partial under incomplete coverage and gates insufficient samples', () => {
    const incomplete = insightSuggestions(payload([
      mode({
        presetId: 'all-used',
        inventory: lists({ tools: ['kept'] }),
        usage: { skills: [usage('unused', 0)], mcp: [], tools: [usage('kept', 1), usage('historic', 3, true)], cli: [] },
      }),
      mode({ presetId: 'idle', sessions: 99, inventory: lists({ skills: ['unused'] }) }),
    ], { complete: false, indexedSessions: 4, knownSessions: 6 }));
    expect(incomplete.idleStatus).toBe('partial');
    expect(incomplete.coverage).toEqual({ complete: false, indexedSessions: 4, knownSessions: 6 });
    expect(incomplete.evaluatedModes).toBe(2);
    expect(incomplete.idleCount).toBe(1);
    expect(incomplete.suggestions.map(item => item.modeKey)).toEqual(['idle']);
    expect(incomplete.suggestions[0]?.sessions).toBe(99);

    const unknown = insightSuggestions(payload([
      mode({ presetId: 'used-mode', inventory: lists({ tools: ['kept'] }), usage: { skills: [], mcp: [], tools: [usage('kept', 1)], cli: [] } }),
    ], { complete: true, unknown: true }));
    expect(unknown.idleStatus).toBe('partial');
    expect(unknown.coverage.complete).toBe(false);
    expect(unknown.suggestions).toEqual([]);

    const insufficient = insightSuggestions(payload([
      mode({ presetId: 'small', sessions: INSIGHT_SUGGESTION_MIN_SESSIONS - 1, inventory: lists({ skills: ['unused'] }) }),
    ]), ALL_MODES, 'zh-CN');
    expect(insufficient.idleStatus).toBe('insufficient');
    expect(insufficient.evaluatedModes).toBe(0);
    expect(insufficient.idleCount).toBe(0);
    expect(insufficient.suggestions).toEqual([]);

    const selectedMissing = insightSuggestions(payload([
      mode({ presetId: 'idle', inventory: lists({ skills: ['unused'] }) }),
    ]), 'missing', 'zh-CN');
    expect(selectedMissing.idleStatus).toBe('insufficient');

    const selected = insightSuggestions(payload([
      mode({ presetId: 'idle', inventory: lists({ skills: ['unused'] }) }),
      mode({ presetId: 'other', inventory: lists({ skills: ['other-unused'] }) }),
    ]), 'idle', 'zh-CN');
    expect(selected.suggestions.map(item => item.modeKey)).toEqual(['idle']);
    expect(selected.idleCount).toBe(1);
  });

  it('renders an actionable card with the full capability list, public rules and configuration button', () => {
    const report = insightSuggestions(payload([
      mode({
        presetId: 'alpha', label: 'Alpha',
        inventory: lists({ skills: ['used', 'unused', 'unused-two'], mcp: ['m-idle'], tools: ['t-idle'] }),
        usage: { skills: [usage('used', 1)], mcp: [], tools: [usage('historic', 2, true)], cli: [] },
      }),
    ]), ALL_MODES, 'zh-CN');
    const seen: string[] = [];
    const markup = renderToStaticMarkup(React.createElement(InsightsSuggestions, {
      report, locale: 'zh-CN', onOpenConfiguration: (presetId: string) => { seen.push(presetId); },
    }));
    expect(markup).toContain('优化建议');
    expect(markup).toContain('仅建议');
    expect(markup).toContain('不会自动修改预设或能力开关');
    expect(markup).toContain('1 个模式可精简');
    expect(markup).toContain('Alpha：4 个已启用能力未观测到调用');
    expect(markup).toContain('占该模式已启用能力 5 个的 80%');
    expect(markup).toContain('建议在「Alpha」的预设默认能力中关闭这 4 个能力。');
    expect(markup).toContain('打开 Alpha 配置');
    expect(markup).toContain('查看全部 4 个能力');
    expect(markup).toContain('Skills 2');
    expect(markup).toContain('unused、unused-two');
    expect(markup).toContain('MCP 1');
    expect(markup).toContain('工具 1');
    expect(markup).not.toContain('historic');
    expect(markup).toContain('当前已评估 1 个模式');
    expect(markup).toContain('计算规则与口径');
    expect(markup).toContain('CLI 没有预设开关');
    expect(markup).toContain('最多展示前 3 个模式');
    expect(markup).toContain('不估算 token 或费用');
    expect(markup).toContain('<details');
    expect(seen).toEqual([]);

    const withoutButton = renderToStaticMarkup(React.createElement(InsightsSuggestions, { report, locale: 'zh-CN' }));
    expect(withoutButton).not.toContain('ci-suggestion-open');

    const englishReport = insightSuggestions(payload([
      mode({ presetId: 'beta', label: 'Beta', inventory: lists({ skills: ['used', 'unused'] }), usage: { skills: [usage('used', 1)], mcp: [], tools: [], cli: [] } }),
    ]), ALL_MODES, 'en-US');
    const english = renderToStaticMarkup(React.createElement(InsightsSuggestions, { report: englishReport, locale: 'en-US' }));
    expect(english).toContain('Optimization suggestions');
    expect(english).toContain('Beta: 1 enabled capabilities with no observed calls');
    expect(english).toContain('0 calls across 6 observed sessions');
    expect(english).toContain('unused');
    expect(english).toContain('modes evaluated: 1');
    expect(english).toContain('How suggestions are calculated');
  });

  it('renders partial, empty and insufficient states with honest coverage wording', () => {
    const incompleteReport = insightSuggestions(payload([
      mode({
        presetId: 'alpha', label: 'Alpha',
        inventory: lists({ tools: ['kept', 'idle-unused'] }),
        usage: { skills: [], mcp: [], tools: [usage('kept', 1)], cli: [] },
      }),
    ], { complete: false, indexedSessions: 4, knownSessions: 6 }), ALL_MODES, 'zh-CN');
    const incompleteMarkup = renderToStaticMarkup(React.createElement(InsightsSuggestions, { report: incompleteReport, locale: 'zh-CN' }));
    expect(incompleteReport.idleStatus).toBe('partial');
    expect(incompleteMarkup).toContain('统计尚未完整覆盖（已索引 4 / 6 个会话）');
    expect(incompleteMarkup).toContain('可初步精简');
    expect(incompleteMarkup).toContain('建议先确认用途');
    expect(incompleteMarkup).toContain('idle-unused');
    expect(incompleteMarkup).not.toContain('暂不生成');

    const partialEmpty = insightSuggestions(payload([
      mode({
        inventory: lists({ skills: ['used'] }),
        usage: { skills: [usage('used', 1)], mcp: [], tools: [], cli: [] },
      }),
    ], { complete: false, indexedSessions: 2, knownSessions: 8 }), ALL_MODES, 'zh-CN');
    const partialEmptyMarkup = renderToStaticMarkup(React.createElement(InsightsSuggestions, { report: partialEmpty, locale: 'zh-CN' }));
    expect(partialEmptyMarkup).toContain('已观测范围内没有发现需要精简的已启用能力');
    expect(partialEmptyMarkup).not.toContain('ci-suggestions-list');
    expect(partialEmptyMarkup).not.toContain('统计尚未完整覆盖（已索引');

    const insufficient = insightSuggestions(payload([
      mode({ sessions: 1, inventory: lists({ skills: ['unused'] }) }),
    ]), ALL_MODES, 'zh-CN');
    const insufficientMarkup = renderToStaticMarkup(React.createElement(InsightsSuggestions, { report: insufficient, locale: 'zh-CN' }));
    expect(insufficientMarkup).toContain('所选模式缺少足够样本或可用能力清单');
    expect(insufficientMarkup).not.toContain('当前已观测数据下');

    const empty = insightSuggestions(payload([
      mode({ inventory: lists({ skills: ['used'] }), usage: { skills: [usage('used', 1)], mcp: [], tools: [], cli: [] } }),
    ]), ALL_MODES, 'zh-CN');
    const emptyMarkup = renderToStaticMarkup(React.createElement(InsightsSuggestions, { report: empty, locale: 'zh-CN' }));
    expect(emptyMarkup).toContain('当前已观测数据下，没有发现需要精简的已启用能力。');
    expect(emptyMarkup).toContain('0 个模式可精简');
    expect(emptyMarkup).not.toContain('ci-suggestions-list');
  });

  it('ships styles for suggestion cards, full capability lists and public rules', () => {
    expect(INSIGHTS_CSS).toContain('.ci-suggestions-list{');
    expect(INSIGHTS_CSS).toContain('.ci-suggestion-action-row{');
    expect(INSIGHTS_CSS).toContain('.ci-suggestion-items{');
    expect(INSIGHTS_CSS).toContain('.ci-suggestion-group-names{');
    expect(INSIGHTS_CSS).toContain('.ci-suggestions-rules');
    expect(INSIGHTS_CSS).not.toContain('.ci-suggestion-removed');
    expect(INSIGHT_CATEGORIES).toContain('cli');
  });
});
