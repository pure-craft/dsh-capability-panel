import { homedir } from 'node:os';

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413 | 415 | 503,
    message: string,
  ) {
    super(message);
  }
}

// Path segments stop at separators or punctuation commonly following a path in
// diagnostics, while allowing spaces (Windows/macOS user names can contain them).
const PATH_SEGMENT = String.raw`[^\\/\r\n'"<>|:*?()[\]{},;]+`;

// Standard home-directory shapes used as a fallback when the process home is a
// custom location or the diagnostic came from another machine.
const DRIVE_HOME = new RegExp(String.raw`\b[A-Za-z]:[\\/]+[Uu]sers[\\/]+${PATH_SEGMENT}`, 'g');
const UNC_HOME = new RegExp(String.raw`\\\\[^\\/\s]+\\+[Uu]sers\\+${PATH_SEGMENT}`, 'g');
const UNIX_HOME = new RegExp(String.raw`(^|[\s'"(=\[{,:;]|file:\/\/+)\/(?:Users|home)\/${PATH_SEGMENT}`, 'g');
const ROOT_HOME = /(^|[\s'"(=\[{,:;]|file:\/\/+)\/root(?=$|[\\/\s'")\]},;:])/g;

function runtimeHomes(): string[] {
  const homes = [process.env['HOME'], process.env['USERPROFILE'], process.env['DSH_HOME'], homedir()]
    .filter((home): home is string => home !== undefined && home.length > 1);
  return [...new Set(homes)];
}

function decodeOnce(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function homePrefixPattern(home: string): RegExp {
  const prefix = home.split(/[\\/]+/).map(escapeRegExp).join(String.raw`[\\/]+`);
  return new RegExp(String.raw`(^|[^A-Za-z0-9_.~-])${prefix}(?=$|[\\/:\s'"\]},;])`, 'gi');
}

function redactPlain(text: string, homes: readonly string[]): string {
  let out = text
    .replace(DRIVE_HOME, '~')
    .replace(UNC_HOME, '~')
    .replace(UNIX_HOME, '$1~')
    .replace(ROOT_HOME, '$1~');
  // Exact runtime homes (including custom HOME locations) take precedence over
  // the generic patterns without over-redacting unrelated directories that
  // merely contain a "users" segment.
  for (const home of homes) out = out.replace(homePrefixPattern(home), '$1~');
  return out;
}

/** Strip personal home-directory prefixes from diagnostics before they reach UI/HTTP responses. */
export function redactDiagnostic(text: string, homes: readonly string[] = runtimeHomes()): string {
  return redactPlain(decodeOnce(text), homes);
}

export function errorMessage(error: unknown): string {
  return redactDiagnostic(error instanceof Error ? error.message : String(error));
}
