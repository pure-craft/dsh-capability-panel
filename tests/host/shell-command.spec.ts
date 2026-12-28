import { describe, expect, it } from 'vitest';
import { extractShellCommands, normalizeCommandName } from '../../src/host/shell-command.js';

const run = (command: string) => extractShellCommands({ command });

describe('shell command extraction', () => {
  it('normalizes command names and rejects invalid tokens', () => {
    expect(normalizeCommandName('  /usr/local/bin/flash-jenkins --help  ')).toBe('flash-jenkins');
    expect(normalizeCommandName('C:\\tools\\lark-cli.exe status')).toBe('lark-cli');
    expect(normalizeCommandName('')).toBe('');
    expect(normalizeCommandName('   ')).toBe('');
    expect(normalizeCommandName('bad$name')).toBe('');
    expect(normalizeCommandName('/')).toBe('');
  });

  it('ignores heredoc bodies, here-strings, quotes, comments and redirections', () => {
    const command = [
      "cd /repo && python3 - <<'PY'",
      'import os',
      'print("const git lark-cli")',
      'PY',
      'node <<NODE',
      'const x = 1',
      'NODE',
      'cat <<-EOF > /tmp/out',
      '\tgit status',
      '\tEOF',
      'cat <<A <<B',
      'lark-cli fake',
      'A',
      'flash-jenkins fake',
      'B',
      'echo "$(lark-cli hidden)" "a\\"b" \'c\' `date`; # git comment',
      'lark-cli docs +search 2>&1 | jq .',
      'git status > /tmp/log < /dev/null &>> /tmp/err',
    ].join('\n');
    expect(run(command)).toEqual(['python3', 'node', 'cat', 'lark-cli', 'jq', 'git']);
  });

  it('handles compound commands, control keywords, loops and wrappers', () => {
    expect(run('if true; then git status; elif false; then npm test; else sed -n 1p; fi')).toEqual(['git', 'npm', 'sed']);
    expect(run('while false; do { lark-cli a; }; done')).toEqual(['lark-cli']);
    expect(run('for f in a b; do flash-jenkins "$f"; done; select x in a; do git; done')).toEqual(['flash-jenkins', 'git']);
    expect(run('for f in a b')).toEqual([]);
    expect(run('for f in a b do flash-jenkins')).toEqual(['flash-jenkins']);
    expect(run('for f in a b; echo done')).toEqual([]);
    expect(run('case $mode in a) lark-cli test;; esac')).toEqual(['lark-cli']);
    expect(run('function helper() { flash-kit i18n; }')).toEqual(['flash-kit']);
    expect(run('command -v lark-cli; type flash-kit; echo ok; time git status')).toEqual(['git']);
    expect(run('FOO=1 BAR="a b" /usr/bin/env tool --flag; "quoted" arg; $CMD arg; . ./env.sh')).toEqual(['env']);
    expect(run('git status && git diff || npm test | sed -n 1p & git log')).toEqual(['git', 'npm', 'sed']);
  });

  it('handles continuations, comments, substitutions and malformed words', () => {
    expect(run('\\\ngit status')).toEqual(['git']);
    expect(run('# only a comment')).toEqual([]);
    expect(run('git status # trailing comment')).toEqual(['git']);
    expect(run('echo $(echo (nested\\)) ok) && git status')).toEqual(['git']);
    expect(run('VAR=$(echo a(b)c) git status')).toEqual(['git']);
    expect(run('echo "unterminated')).toEqual([]);
    expect(run('echo $(unterminated')).toEqual([]);
    expect(run('echo "line\\\ncontinued" "a\\q" "a\\$b" "a\\\\b" "a\\`b"')).toEqual([]);
    expect(run('echo `unterminated')).toEqual([]);
    expect(run('echo `escaped\\`tick`')).toEqual([]);
    expect(run('git\\')).toEqual([]);
    expect(run('git\\\nstatus')).toEqual([]);
    expect(run('git status   ')).toEqual(['git']);
    expect(run('echo \\')).toEqual([]);
    expect(run('foo\\ bar')).toEqual([]);
  });

  it('parses all redirection forms and missing targets safely', () => {
    expect(run('cat < in > out >> append <> both >| force 2>&1 3<&0')).toEqual(['cat']);
    expect(run('cat <<< "here" && git status')).toEqual(['cat', 'git']);
    expect(run('cat &> out &>> err && git status')).toEqual(['cat', 'git']);
    expect(run('cat &>')).toEqual(['cat']);
    expect(run('cat >')).toEqual(['cat']);
    expect(run('cat >\n git status')).toEqual(['cat', 'git']);
    expect(run('cat <<')).toEqual(['cat']);
    expect(run("cat <<''\ngit status")).toEqual(['cat', 'git']);
    expect(run('123abc')).toEqual(['123abc']);
    expect(run('2')).toEqual(['2']);
  });

  it('keeps the bounded deduplicated command list', () => {
    expect(run('; ; git status ;; git diff &&& | ( git log )')).toEqual(['git']);
    expect(run('foo; foo; bar')).toEqual(['foo', 'bar']);
    expect(run(Array.from({ length: 25 }, (_, index) => `cmd${index}`).join(';'))).toHaveLength(20);
    expect(run('a'.repeat(100))[0]).toHaveLength(64);
    expect(run('')).toEqual([]);
    expect(extractShellCommands(null)).toEqual([]);
    expect(extractShellCommands('not-json')).toEqual([]);
    expect(extractShellCommands({})).toEqual([]);
    expect(extractShellCommands({ command: 5 })).toEqual([]);
  });
});
