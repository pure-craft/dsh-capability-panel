import { describe, expect, it } from 'vitest';
import type { InspectorPayload } from '../src/contract.js';
import { parseInspectorPayload } from '../src/wire.js';

function validPayload(): InspectorPayload {
  return {
    sessionId: 's1',
    skills: [{ name: 'find-skills', state: 'loaded', enabled: true, loadCount: 1, description: 'd', source: 'user-dsh', provider: 'builtin' }],
    mcp: [
      {
        server: 'yunxiao',
        enabled: false,
        tools: [{ name: 'mcp__yunxiao__list_pipelines', label: 'list_pipelines', enabled: false, description: 'd' }],
        source: 'host',
      },
    ],
    systemTools: [{ name: 'bash', label: 'bash', enabled: true }],
    blocked: { 'find-skills': 2 },
    degraded: ['partial'],
  };
}

describe('parseInspectorPayload', () => {
  it('accepts a complete payload', () => {
    expect(parseInspectorPayload(validPayload())).toEqual(validPayload());
  });

  it('accepts the minimal shape (null session, empty lists)', () => {
    const minimal = { sessionId: null, skills: [], mcp: [], systemTools: [], blocked: {} };
    expect(parseInspectorPayload(minimal)).toEqual(minimal);
  });

  it('rejects non-objects and missing required fields', () => {
    expect(parseInspectorPayload(null)).toBeNull();
    expect(parseInspectorPayload([])).toBeNull();
    expect(parseInspectorPayload({ sessionId: 's' })).toBeNull();
  });

  it('rejects a malformed nested MCP tool instead of dropping it silently', () => {
    const bad = validPayload();
    (bad.mcp[0] as { tools: unknown }).tools = [{ name: 42 }];
    expect(parseInspectorPayload(bad)).toBeNull();
  });
});

describe('rejection paths, the version-skew defence', () => {
  /** Parse a payload with one field replaced by a malformed value. */
  function withField(field: string, value: unknown): unknown {
    return { ...validPayload(), [field]: value };
  }

  it('rejects a tool entry whose enabled flag is not a boolean', () => {
    const payload = withField('systemTools', [{ name: 'bash', label: 'bash', enabled: 'yes' }]);
    expect(parseInspectorPayload(payload)).toBeNull();
  });

  it('rejects a tool entry that is not a record at all', () => {
    for (const bad of [null, 'bash', 42, []]) {
      expect(parseInspectorPayload(withField('systemTools', [bad]))).toBeNull();
    }
  });

  it('carries the session preset id through when present and rejects non-string values', () => {
    const withPreset = { ...validPayload(), presetId: 'alpha' };
    expect(parseInspectorPayload(withPreset)?.presetId).toBe('alpha');
    expect(parseInspectorPayload(validPayload())).not.toHaveProperty('presetId');
    expect(parseInspectorPayload({ ...validPayload(), presetId: 42 })).toBeNull();
  });

  it('carries the reserved flag through when present, and omits it otherwise', () => {
    const reserved = withField('systemTools', [
      { name: 'run_code', label: 'run_code', enabled: true, reserved: true },
      { name: 'bash', label: 'bash', enabled: true },
    ]);
    const parsed = parseInspectorPayload(reserved);
    expect(parsed?.systemTools[0]?.reserved).toBe(true);
    expect(parsed?.systemTools[1]).not.toHaveProperty('reserved');
  });

  it('rejects an MCP server missing its name or enabled flag', () => {
    expect(parseInspectorPayload(withField('mcp', [{ enabled: true, tools: [] }]))).toBeNull();
    expect(parseInspectorPayload(withField('mcp', [{ server: 'x', tools: [] }]))).toBeNull();
    expect(parseInspectorPayload(withField('mcp', [null]))).toBeNull();
  });

  it('rejects an MCP server whose tools field is not an array', () => {
    expect(parseInspectorPayload(withField('mcp', [{ server: 'x', enabled: true, tools: {} }]))).toBeNull();
  });

  it('rejects an MCP server carrying a malformed tool', () => {
    const bad = withField('mcp', [{ server: 'x', enabled: true, tools: [{ name: 'a' }] }]);
    expect(parseInspectorPayload(bad)).toBeNull();
  });

  it('rejects a blocked map that is not a record, or holds a non-number', () => {
    for (const bad of [null, [], 'none']) {
      expect(parseInspectorPayload(withField('blocked', bad))).toBeNull();
    }
    expect(parseInspectorPayload(withField('blocked', { bash: 'many' }))).toBeNull();
  });

  it('rejects a degraded field that is not an array of strings', () => {
    expect(parseInspectorPayload(withField('degraded', 'partial'))).toBeNull();
    expect(parseInspectorPayload(withField('degraded', ['ok', 42]))).toBeNull();
  });

  it('accepts a payload with no degraded field', () => {
    const { degraded: _degraded, ...rest } = validPayload();
    const parsed = parseInspectorPayload(rest);
    expect(parsed).not.toBeNull();
    expect(parsed?.degraded).toBeUndefined();
  });

  it('rejects a non-record payload outright', () => {
    for (const bad of [null, undefined, 'payload', 42, []]) {
      expect(parseInspectorPayload(bad)).toBeNull();
    }
  });
});

describe('skill entry rejection', () => {
  function withSkill(skill: unknown): unknown {
    return { ...validPayload(), skills: [skill] };
  }

  it('rejects a skill that is not a record, or has no name', () => {
    for (const bad of [null, 'find-skills', 42, [], { state: 'loaded' }]) {
      expect(parseInspectorPayload(withSkill(bad))).toBeNull();
    }
  });

  it('rejects an unknown load state', () => {
    const base = { name: 'x', enabled: true, loadCount: 1, source: 'bundled', provider: 'builtin' };
    expect(parseInspectorPayload(withSkill({ ...base, state: 'loaded' }))).not.toBeNull();
    for (const state of ['pending', '', null, undefined, 42]) {
      expect(parseInspectorPayload(withSkill({ ...base, state }))).toBeNull();
    }
  });

  it('accepts every state the host emits', () => {
    // A state missing from this list (e.g. 'pruned' dropped from the wire
    // whitelist) would make the panel reject the whole real payload as an
    // error page — this is the positive pin for each known value.
    const base = { name: 'x', enabled: true, loadCount: 1, source: 'bundled', provider: 'builtin' };
    for (const state of ['loaded', 'pruned', 'evicted', 'unloaded']) {
      const parsed = parseInspectorPayload(withSkill({ ...base, state }));
      expect(parsed?.skills[0]?.state).toBe(state);
    }
  });

  it('rejects a skill whose enabled flag or loadCount has the wrong type', () => {
    const base = { name: 'x', state: 'loaded', source: 'bundled', provider: 'builtin' };
    expect(parseInspectorPayload(withSkill({ ...base, enabled: 'yes', loadCount: 1 }))).toBeNull();
    expect(parseInspectorPayload(withSkill({ ...base, enabled: true, loadCount: '1' }))).toBeNull();
  });

  it('treats a non-string description as absent rather than fatal', () => {
    const parsed = parseInspectorPayload(
      withSkill({ name: 'x', state: 'unloaded', enabled: true, loadCount: 0, description: 42, source: 'bundled', provider: 'builtin' }),
    );
    expect(parsed?.skills[0]?.description).toBeUndefined();
  });

  it('rejects a skill missing source or provider', () => {
    const base = { name: 'x', state: 'unloaded', enabled: true, loadCount: 0, provider: 'builtin' };
    expect(parseInspectorPayload(withSkill(base))).toBeNull();
    const base2 = { name: 'x', state: 'unloaded', enabled: true, loadCount: 0, source: 'bundled' };
    expect(parseInspectorPayload(withSkill(base2))).toBeNull();
  });

  it('carries source and provider through on a valid skill', () => {
    const parsed = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'project-dsh', provider: 'filesystem' }),
    );
    expect(parsed?.skills[0]?.source).toBe('project-dsh');
    expect(parsed?.skills[0]?.provider).toBe('filesystem');
  });

  it('carries the discovery path through, treating a non-string path as absent', () => {
    const withPath = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'custom', provider: 'filesystem', path: '/skills/custom' }),
    );
    expect(withPath?.skills[0]?.path).toBe('/skills/custom');
    const withoutPath = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'custom', provider: 'filesystem', path: 42 }),
    );
    expect(withoutPath?.skills[0]?.path).toBeUndefined();
  });

  it('carries the display group through, treating a non-string group as absent', () => {
    const withGroup = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'custom', provider: 'filesystem', group: 'preset:Cordis' }),
    );
    expect(withGroup?.skills[0]?.group).toBe('preset:Cordis');
    const withoutGroup = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'custom', provider: 'filesystem', group: 42 }),
    );
    expect(withoutGroup?.skills[0]?.group).toBeUndefined();
  });

  it('carries the preview address through, treating a non-string address as absent', () => {
    const address = 'dsh-resource://file/session/s1/.dsh/skills/x/SKILL.md';
    const withAddress = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'user-dsh', provider: 'filesystem', fileAddress: address }),
    );
    expect(withAddress?.skills[0]?.fileAddress).toBe(address);
    const withoutAddress = parseInspectorPayload(
      withSkill({ name: 'x', state: 'loaded', enabled: true, loadCount: 1, source: 'user-dsh', provider: 'filesystem', fileAddress: 42 }),
    );
    expect(withoutAddress?.skills[0]?.fileAddress).toBeUndefined();
  });
});

describe('MCP server source', () => {
  it('accepts a server with an optional source', () => {
    const payload = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [], source: 'my-preset' }] };
    const parsed = parseInspectorPayload(payload);
    expect(parsed?.mcp[0]?.source).toBe('my-preset');
  });

  it('accepts a server without a source', () => {
    const payload = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [] }] };
    const parsed = parseInspectorPayload(payload);
    expect(parsed?.mcp[0]?.source).toBeUndefined();
  });

  it('omits a non-string source without rejecting the server', () => {
    const payload = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [], source: 42 }] };
    // Non-string source is treated as absent (optString), not fatal.
    const parsed = parseInspectorPayload(payload);
    expect(parsed?.mcp[0]?.source).toBeUndefined();
  });

  it('carries unavailable and reconnectable through, omitting them when absent', () => {
    const payload = { ...validPayload(), mcp: [{ server: 'x', enabled: false, tools: [], unavailable: true, reconnectable: true }] };
    expect(parseInspectorPayload(payload)?.mcp[0]).toMatchObject({ unavailable: true, reconnectable: true });
    const plain = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [] }] };
    expect(parseInspectorPayload(plain)?.mcp[0]).not.toHaveProperty('unavailable');
    expect(parseInspectorPayload(plain)?.mcp[0]).not.toHaveProperty('reconnectable');
    const wrong = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [], unavailable: 'yes' }] };
    expect(parseInspectorPayload(wrong)?.mcp[0]).not.toHaveProperty('unavailable');
  });

  it('carries the server path through, treating a non-string path as absent', () => {
    const payload = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [], source: 'host', path: '~/.dsh' }] };
    expect(parseInspectorPayload(payload)?.mcp[0]?.path).toBe('~/.dsh');
    const noPath = { ...validPayload(), mcp: [{ server: 'x', enabled: true, tools: [], source: 'host', path: 7 }] };
    expect(parseInspectorPayload(noPath)?.mcp[0]?.path).toBeUndefined();
  });
});


describe('CLI exposure entries', () => {
  function withField(field: string, value: unknown): unknown {
    return { ...validPayload(), [field]: value };
  }

  it('accepts local and plugin CLI entries and preserves optional package names', () => {
    const payload = {
      ...validPayload(),
      cli: [
        { name: 'git', usage: 'git usage', source: 'local' },
        { name: 'jira-cli', usage: 'jira usage', source: 'plugin', packageName: '@acme/dsh-jira' },
      ],
    };
    expect(parseInspectorPayload(payload)).toEqual(payload);
  });

  it('omits a non-string package name without rejecting the entry', () => {
    const payload = { ...validPayload(), cli: [{ name: 'jira-cli', usage: 'jira usage', source: 'plugin', packageName: 42 }] };
    const parsed = parseInspectorPayload(payload);
    expect(parsed?.cli?.[0]).toEqual({ name: 'jira-cli', usage: 'jira usage', source: 'plugin' });
  });

  it('rejects a CLI field that is not an array or contains malformed entries', () => {
    for (const bad of [null, {}, 'cli']) {
      expect(parseInspectorPayload(withField('cli', bad))).toBeNull();
    }
    for (const entry of [
      null,
      [],
      { name: 'x', usage: 'u' },
      { name: 42, usage: 'u', source: 'local' },
      { name: 'x', usage: 42, source: 'local' },
      { name: 'x', usage: 'u', source: 'connector' },
    ]) {
      expect(parseInspectorPayload(withField('cli', [entry]))).toBeNull();
    }
  });
});
