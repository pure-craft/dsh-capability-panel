import { describe, expect, it } from 'vitest';
import { CLI_MAX_CONNECTORS, CLI_MAX_ENTRIES, CLI_MAX_ID, CLI_MAX_NAME, CLI_MAX_PRESETS, CLI_MAX_USAGE } from '../src/cli-contract.js';
import { decodeCliConnectors, decodeCliDocument } from '../src/cli-wire.js';

const sample = { id: 'formatter', name: ' example ', usage: 'usage\n  example input', presetIds: ['standard', 'ptc'] };
const document = (entries: unknown = [sample], revision: unknown = 'initial') => ({ entries, revision });

describe('CLI wire configuration', () => {
  it('normalizes the name, preserves usage formatting, and copies the known fields', () => {
    const result = decodeCliDocument(document([{ ...sample, ignored: true }]));
    expect(result).toEqual({ revision: 'initial', entries: [{ ...sample, name: 'example' }] });
    expect(result.entries[0]?.presetIds).not.toBe(sample.presetIds);
    expect(decodeCliDocument(document([])).entries).toEqual([]);
  });

  it.each([
    null, [], document(null), document([], ''), document([], ' stale '), document([], 'x'.repeat(CLI_MAX_ID + 1)),
    document(Array.from({ length: CLI_MAX_ENTRIES + 1 }, () => sample)), document([null]),
    document([sample, sample]), document([{ ...sample, id: '' }]),
    document([{ ...sample, name: 'x'.repeat(CLI_MAX_NAME + 1) }]), document([{ ...sample, name: '  ' }]),
    document([{ ...sample, usage: 'x'.repeat(CLI_MAX_USAGE + 1) }]), document([{ ...sample, usage: 0 }]),
    document([{ ...sample, presetIds: ['ptc', 'ptc'] }]), document([{ ...sample, presetIds: [' standard '] }]),
    document([{ ...sample, presetIds: Array.from({ length: CLI_MAX_PRESETS + 1 }, (_, i) => `${i}`) }]),
  ])('rejects invalid input %#', (raw) => {
    expect(() => decodeCliDocument(raw)).toThrow();
  });
});

describe('CLI connector wire payload', () => {
  const connector = { packageName: '@deepseek-ai/dsh-feishu', name: 'Feishu', nameZh: '飞书', program: 'lark-cli' };
  const thirdParty = { packageName: '@acme/dsh-jira-cli', name: 'Jira CLI', nameZh: 'Jira 命令行' };
  const payload = (connectors: unknown = [connector, thirdParty]) => ({ connectors });

  it('copies only the documented read-only fields, including optional names and command names', () => {
    const bare = { packageName: '@acme/bare', name: 'Bare' };
    expect(decodeCliConnectors(payload([{ ...connector, ignored: true }, { ...thirdParty, program: undefined }, bare]))).toEqual([connector, thirdParty, bare]);
    expect(decodeCliConnectors(payload([]))).toEqual([]);
  });

  it.each([
    null, [], payload(null), payload([null]), payload([connector, connector]),
    payload([{ ...thirdParty, packageName: '' }]), payload([{ ...thirdParty, packageName: ' pkg ' }]),
    payload([{ ...thirdParty, name: '' }]), payload([{ ...thirdParty, name: '  ' }]), payload([{ ...thirdParty, name: 0 }]),
    payload([{ ...connector, nameZh: '' }]), payload([{ ...connector, nameZh: 0 }]), payload([{ ...connector, program: '' }]), payload([{ ...connector, program: ' lark-cli ' }]),
    payload(Array.from({ length: CLI_MAX_CONNECTORS + 1 }, (_, i) => ({ ...thirdParty, packageName: `@acme/c${i}` }))),
  ])('rejects invalid connector input %#', (raw) => {
    expect(() => decodeCliConnectors(raw)).toThrow();
  });
});
