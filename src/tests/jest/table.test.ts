/* Copyright(c) 2026 Philip Mulcahy. */

'use strict';

jest.mock('../../js/datatable_wrap', () => ({}));

import { normalizeCellValue } from '../../js/table';

describe('table.normalizeCellValue', () => {
  test('normalizes zero currency strings to 0', () => {
    expect(normalizeCellValue('$0.00')).toBe(0);
    expect(normalizeCellValue('£0.00')).toBe(0);
    expect(normalizeCellValue('€0,00')).toBe(0);
    expect(normalizeCellValue('USD 0.00')).toBe(0);
    expect(normalizeCellValue('0.00')).toBe(0);
  });

  test('preserves non-zero currency strings and text values', () => {
    expect(normalizeCellValue('$12.34')).toBe('$12.34');
    expect(normalizeCellValue('€1,50')).toBe('€1,50');
    expect(normalizeCellValue('N/A')).toBe('N/A');
    expect(normalizeCellValue('order-123')).toBe('order-123');
  });

  test('preserves empty string and normalizes null/undefined/NaN to 0', () => {
    expect(normalizeCellValue('')).toBe('');
    expect(normalizeCellValue(0)).toBe('');
    expect(normalizeCellValue(null)).toBe(0);
    expect(normalizeCellValue(undefined as unknown as string)).toBe(0);
    expect(normalizeCellValue(NaN)).toBe(0);
  });
});
