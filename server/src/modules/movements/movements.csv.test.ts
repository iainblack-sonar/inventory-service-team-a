import { describe, it, expect } from 'vitest';
import { CSV_HEADER, escapeCsvField, movementsToCsv, neutralizeFormula } from './movements.csv';
import type { Movement } from './movements.repo';

const movement = (o: Partial<Movement> = {}): Movement => ({
  id: 1,
  product_id: 2,
  type: 'IN',
  quantity_change: 3,
  quantity_after: 4,
  reason: null,
  created_by: 1,
  created_at: '2026-03-10 12:00:00',
  ...o,
});

describe('escapeCsvField', () => {
  it('leaves plain values unchanged', () => {
    expect(escapeCsvField('Stock received')).toBe('Stock received');
  });

  it('quotes values containing a comma, a quote, LF or CR, doubling inner quotes', () => {
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvField('line1\rline2')).toBe('"line1\rline2"');
  });
});

describe('neutralizeFormula', () => {
  it.each(['=', '+', '-', '@', '\t', '\r'])('prefixes a leading %j with a single quote', (c) => {
    expect(neutralizeFormula(`${c}1+1`)).toBe(`'${c}1+1`);
  });

  it('leaves other values unchanged, including prefix characters that are not leading', () => {
    expect(neutralizeFormula('Stock 1+1')).toBe('Stock 1+1');
    expect(neutralizeFormula('')).toBe('');
  });
});

describe('movementsToCsv', () => {
  it('writes only the header row when there are no movements', () => {
    expect(movementsToCsv([])).toBe(`${CSV_HEADER}\n`);
  });

  it('writes one row per movement with empty fields for null values', () => {
    const csv = movementsToCsv([movement({ reason: null, created_by: null })]);
    expect(csv).toBe(`${CSV_HEADER}\n1,2,IN,3,4,,,2026-03-10 12:00:00\n`);
  });

  it('does not prefix a negative quantity_change', () => {
    const csv = movementsToCsv([movement({ type: 'ADJUST', quantity_change: -2, quantity_after: 3, reason: 'count' })]);
    expect(csv.split('\n')[1]).toBe('1,2,ADJUST,-2,3,count,1,2026-03-10 12:00:00');
  });

  it('neutralizes a reason and created_by that start with a prefix character', () => {
    const csv = movementsToCsv([movement({ reason: '=SUM(A1)', created_by: -1 })]);
    expect(csv.split('\n')[1]).toBe("1,2,IN,3,4,'=SUM(A1),'-1,2026-03-10 12:00:00");
  });

  it('quotes a reason with commas, quotes and newlines', () => {
    const csv = movementsToCsv([movement({ reason: 'a, "b"\nc' })]);
    expect(csv).toContain('"a, ""b""\nc"');
  });
});
