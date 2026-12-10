import { describe, expect, it } from 'vitest';
import type { HistoryTest, TestMode } from '@shared/index';
import { bandStats, formatDay, formatDelta } from './history';

const t = (mode: TestMode, overall: number | null) => ({ mode, overall }) as HistoryTest;

describe('history helpers', () => {
  it('shows the change, and nothing when there is none', () => {
    expect(formatDelta(6, 5.5)).toBe('+0.5');
    expect(formatDelta(5, 6)).toBe('−1');
    expect(formatDelta(6, 6)).toBe('');
    expect(formatDelta(6, undefined)).toBe('');
  });

  it('writes the year only for other years', () => {
    const now = new Date(2026, 11, 10);
    expect(formatDay(new Date(2026, 11, 3).toISOString(), now)).toBe('3 Dec');
    expect(formatDay(new Date(2025, 11, 3).toISOString(), now)).toBe('3 Dec 2025');
  });

  it('counts single parts only while there is no full test', () => {
    const r = bandStats([t('p1', 8), t('full', null), t('full', 5.5), t('full', 6.5)]);
    expect([r?.last.overall, r?.best.overall, r?.fullOnly]).toEqual([5.5, 6.5, true]);
    expect(bandStats([t('p1', 4), t('p3', 7)])).toMatchObject({ fullOnly: false });
    expect(bandStats([t('full', null)])).toBeNull();
  });
});
