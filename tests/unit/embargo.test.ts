import { describe, expect, it } from 'vitest';

import { classifyStoredEmbargo } from '../../src/features/press-kit/shared/embargo';

describe('stored embargo classification', () => {
  it('treats a missing value as no embargo', () => {
    expect(classifyStoredEmbargo(undefined, null)).toEqual({ kind: 'none' });
    expect(classifyStoredEmbargo(null, 'null')).toEqual({ kind: 'none' });
  });

  it('accepts only an integer of milliseconds that gives a valid date', () => {
    expect(classifyStoredEmbargo(1_700_000_000_000, 'integer')).toEqual({
      kind: 'date',
      until: new Date(1_700_000_000_000),
    });
    expect(classifyStoredEmbargo(0, 'integer')).toMatchObject({ kind: 'date' });
  });

  it('withholds everything else', () => {
    expect(classifyStoredEmbargo('soon', 'text')).toEqual({ kind: 'unreadable' });
    // A driver can hand back a nullish value for a non-finite real such as 1e999.
    expect(classifyStoredEmbargo(null, 'real')).toEqual({ kind: 'unreadable' });
    expect(classifyStoredEmbargo(undefined, 'real')).toEqual({ kind: 'unreadable' });
    expect(classifyStoredEmbargo(1.5, 'real')).toEqual({ kind: 'unreadable' });
    expect(classifyStoredEmbargo(Buffer.from([0]), 'blob')).toEqual({ kind: 'unreadable' });
    expect(classifyStoredEmbargo(8.64e15 + 1, 'integer')).toEqual({ kind: 'unreadable' });
    expect(classifyStoredEmbargo(Number.NaN, 'integer')).toEqual({ kind: 'unreadable' });
  });
});
