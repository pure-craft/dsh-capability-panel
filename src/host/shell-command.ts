/**
 * Bounded executable extraction for shell tool calls.
 *
 * This is a deliberately small shell lexer, not an interpreter: it skips
 * quotes, comments, redirections and heredoc bodies, then records the first
 * executable of every simple command. The resulting names are raw candidates;
 * the read side decides which of them are registered CLIs.
 */
export const MAX_COMMANDS_PER_CALL = 20;
export const MAX_COMMAND_LENGTH = 64;

const SHELL_BUILTINS: ReadonlySet<string> = new Set([
  'cd', 'export', 'set', 'source', '.', 'echo', 'printf', 'test', 'true', 'false', 'pwd',
  'return', 'exit', 'unset', 'alias', 'trap', 'wait', 'read', 'eval', 'exec', 'local',
  'declare', 'let', 'shift', 'break', 'continue', 'command', 'type', 'hash', 'umask',
  'ulimit', 'builtin', 'getopts', 'enable', ':', '[', '[[', ']]',
]);
const COMMAND_KEYWORDS: ReadonlySet<string> = new Set([
  'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'done', 'fi', 'esac', '!', 'time', '{', '}',
]);
const WORD_END = new Set([' ', '\t', '\r', '\n', ';', '|', '&', '(', ')', '<', '>']);

export function normalizeCommandName(value: string): string {
  const token = value.trim().split(/\s+/u)[0]!;
  if (token === '') return '';
  const base = token.replace(/^.*[\\/]/u, '').replace(/\.exe$/iu, '');
  return /^[A-Za-z0-9._-]+$/u.test(base) ? base : '';
}

interface ShellWord { value: string; quoted: boolean; end: number }
interface PendingHeredoc { delimiter: string; stripTabs: boolean }

function skipBalancedParens(source: string, start: number): number {
  let depth = 0;
  let index = start;
  while (index < source.length) {
    const char = source[index]!;
    if (char === '\\') { index += 2; continue; }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
    index += 1;
  }
  return source.length;
}

function readWord(source: string, start: number): ShellWord {
  let index = start;
  let value = '';
  let quoted = false;
  while (index < source.length) {
    const char = source[index]!;
    if (WORD_END.has(char)) break;
    if (char === '\\') {
      quoted = true;
      const next = source[index + 1];
      if (next === undefined) { index += 1; break; }
      if (next === '\n') { index += 2; continue; }
      value += next;
      index += 2;
      continue;
    }
    if (char === '$' && source[index + 1] === '(') {
      quoted = true;
      const end = skipBalancedParens(source, index + 1);
      value += source.slice(index, end);
      index = end;
      continue;
    }
    if (char === '\'' || char === '"' || char === '`') {
      quoted = true;
      const quote = char;
      index += 1;
      while (index < source.length && source[index] !== quote) {
        const inner = source[index]!;
        if (quote === '"' && inner === '\\' && index + 1 < source.length) {
          const next = source[index + 1]!;
          if (next === '"' || next === '\\' || next === '$' || next === '`') { value += next; index += 2; continue; }
          if (next === '\n') { index += 2; continue; }
        }
        value += inner;
        index += 1;
      }
      if (index < source.length) index += 1;
      continue;
    }
    value += char;
    index += 1;
  }
  return { value, quoted, end: index };
}

function skipBlanks(source: string, start: number): number {
  let index = start;
  while (index < source.length && (source[index] === ' ' || source[index] === '\t' || source[index] === '\r')) index += 1;
  return index;
}

function isAssignment(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/u.test(value);
}

function readRedirection(source: string, start: number): { end: number; heredoc?: PendingHeredoc } | undefined {
  let index = start;
  while (index < source.length && /[0-9]/u.test(source[index]!)) index += 1;
  if (source[index] === '&' && source[index + 1] === '>') {
    index += source[index + 2] === '>' ? 3 : 2;
    index = skipBlanks(source, index);
    if (index >= source.length || WORD_END.has(source[index]!)) return { end: index };
    return { end: readWord(source, index).end };
  }
  if (source[index] !== '<' && source[index] !== '>') return undefined;
  let operator = source[index]!;
  const three = source.slice(index, index + 3);
  const two = source.slice(index, index + 2);
  if (three === '<<<') operator = three;
  else if (two === '<<' || two === '<>' || two === '>>' || two === '>|' || two === '>&' || two === '<&') {
    operator = two === '<<' && source[index + 2] === '-' ? source.slice(index, index + 3) : two;
  }
  index += operator.length;
  index = skipBlanks(source, index);
  if (index >= source.length || WORD_END.has(source[index]!)) return { end: index };
  const word = readWord(source, index);
  index = word.end;
  if ((operator === '<<' || operator === '<<-') && word.value !== '') {
    return { end: index, heredoc: { delimiter: word.value, stripTabs: operator === '<<-' } };
  }
  return { end: index };
}

function skipHeredocBodies(source: string, start: number, pending: readonly PendingHeredoc[]): number {
  let index = start;
  for (const heredoc of pending) {
    while (index < source.length) {
      const newline = source.indexOf('\n', index);
      const end = newline === -1 ? source.length : newline;
      let line = source.slice(index, end).replace(/\r$/u, '');
      if (heredoc.stripTabs) line = line.replace(/^\t+/u, '');
      index = newline === -1 ? source.length : newline + 1;
      if (line === heredoc.delimiter) break;
    }
  }
  return index;
}

function commandArgument(raw: unknown): string | undefined {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return undefined; }
  }
  if (value === null || typeof value !== 'object') return undefined;
  const command = (value as Record<string, unknown>)['command'];
  return typeof command === 'string' && command.trim() !== '' ? command : undefined;
}

export function extractShellCommands(raw: unknown): string[] {
  const source = commandArgument(raw);
  if (source === undefined) return [];
  const commands: string[] = [];
  const seen = new Set<string>();
  const pending: PendingHeredoc[] = [];
  let index = 0;
  let expecting = true;

  const push = (name: string): void => {
    if (SHELL_BUILTINS.has(name) || seen.has(name)) return;
    seen.add(name);
    commands.push(name.slice(0, MAX_COMMAND_LENGTH));
  };

  while (index < source.length && commands.length < MAX_COMMANDS_PER_CALL) {
    const skipped = skipBlanks(source, index);
    index = skipped;
    if (index >= source.length) break;
    if (source[index] === '\\' && source[index + 1] === '\n') { index += 2; continue; }
    if (source[index] === '#') {
      const newline = source.indexOf('\n', index);
      index = newline === -1 ? source.length : newline;
      continue;
    }
    const char = source[index]!;
    if (char === '\n') {
      index += 1;
      if (pending.length > 0) {
        index = skipHeredocBodies(source, index, pending);
        pending.length = 0;
      }
      expecting = true;
      continue;
    }
    const redirection = readRedirection(source, index);
    if (redirection !== undefined) {
      index = redirection.end;
      if (redirection.heredoc !== undefined) pending.push(redirection.heredoc);
      continue;
    }
    if (char === ';' || char === '|' || char === '&' || char === '(' || char === ')') {
      const doubled = (char === ';' || char === '|' || char === '&') && source[index + 1] === char;
      index += doubled ? 2 : 1;
      expecting = true;
      continue;
    }
    if (!expecting) {
      index = readWord(source, index).end;
      continue;
    }
    const word = readWord(source, index);
    index = word.end;
    if (isAssignment(word.value)) continue;
    if (COMMAND_KEYWORDS.has(word.value)) continue;
    if (word.value === 'for' || word.value === 'select') {
      let found = false;
      while (index < source.length) {
        index = skipBlanks(source, index);
        if (index >= source.length || source[index] === '\n' || ';|&()'.includes(source[index]!)) break;
        const part = readWord(source, index);
        index = part.end;
        if (part.value === 'do') { found = true; break; }
      }
      expecting = found;
      continue;
    }
    if (word.value === 'case' || word.value === 'function' || word.quoted) { expecting = false; continue; }
    const name = normalizeCommandName(word.value);
    if (name === '') { expecting = false; continue; }
    push(name);
    expecting = false;
  }
  return commands;
}
