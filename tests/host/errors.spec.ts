import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorMessage, redactDiagnostic } from '../../src/host/errors.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('host error diagnostics', () => {
  it('strips personal home-directory prefixes from diagnostics', () => {
    expect(redactDiagnostic('cannot read /Users/alice/.dsh/skills')).toBe('cannot read ~/.dsh/skills');
    expect(redactDiagnostic('open /home/bob/project failed')).toBe('open ~/project failed');
    expect(redactDiagnostic('path C:\\Users\\carol\\work\\file.txt')).toBe('path ~\\work\\file.txt');
    expect(redactDiagnostic('root at /root/.dsh')).toBe('root at ~/.dsh');
    expect(redactDiagnostic('plain message')).toBe('plain message');
  });

  it('handles spaces, UNC paths, exact homes, and avoids unrelated users segments', () => {
    expect(redactDiagnostic('open /Users/Alice Smith/Library/file')).toBe('open ~/Library/file');
    expect(redactDiagnostic('share \\\\fileserver\\Users\\alice\\project')).toBe('share ~\\project');
    expect(redactDiagnostic('at /root')).toBe('at ~');
    expect(redactDiagnostic('at /data/users/alice/work')).toBe('at /data/users/alice/work');
    expect(redactDiagnostic('at /data/home/alice/work')).toBe('at /data/home/alice/work');
    expect(redactDiagnostic('at /data/root/work')).toBe('at /data/root/work');
  });

  it('redacts configured homes outside standard locations', () => {
    expect(redactDiagnostic('open /srv/profiles/alice/work failed', ['/srv/profiles/alice'])).toBe('open ~/work failed');
    expect(redactDiagnostic('open D:\\Profiles\\alice\\work failed', ['D:\\Profiles\\alice'])).toBe('open ~\\work failed');
    expect(redactDiagnostic('home /srv/profiles/alice', ['/srv/profiles/alice'])).toBe('home ~');
    expect(redactDiagnostic('not /srv/profiles/alice2/work', ['/srv/profiles/alice'])).toBe('not /srv/profiles/alice2/work');
  });

  it('decodes one URL-encoded layer and tolerates malformed encoding', () => {
    expect(redactDiagnostic('GET %2FUsers%2Falice%2Fwork%3Fq=1')).toBe('GET ~/work?q=1');
    expect(redactDiagnostic('GET /Users/Alice%20Smith/work')).toBe('GET ~/work');
    expect(redactDiagnostic('bad %E0%A4%A /Users/alice/x')).toBe('bad %E0%A4%A ~/x');
  });

  it('ignores short or missing environment home values', () => {
    vi.stubEnv('HOME', '');
    expect(redactDiagnostic('open /Users/alice/work')).toBe('open ~/work');
  });

  it('sanitizes both Error instances and thrown values', () => {
    expect(errorMessage(new Error('failed under /Users/alice/work'))).toBe('failed under ~/work');
    expect(errorMessage('thrown /home/bob/file')).toBe('thrown ~/file');
  });
});
