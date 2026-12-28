import { describe, expect, test } from 'bun:test';
import { getShortName } from '../src/utils/getFormatFileSize';

describe('file name formatting', () => {
  test('keeps the extension attached to a shortened name', () => {
    const name = getShortName('very-long-report-name-2026.final.pdf');

    expect(name.endsWith('.pdf')).toBe(true);
    expect(name).toContain('\u00a0.pdf');
  });

  test('does not change short names', () => {
    expect(getShortName('report.pdf')).toBe('report.pdf');
  });
});
