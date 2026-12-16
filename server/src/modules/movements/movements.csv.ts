import type { Movement } from './movements.repo';

/** Column order of the export. */
export const CSV_HEADER = 'id,product_id,type,quantity_change,quantity_after,reason,created_by,created_at';

/** Values starting with these characters can run as formulas in spreadsheet apps. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** Prefix a single quote so a text value cannot be read as a formula. */
export function neutralizeFormula(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

/** Wrap the field in quotes when it holds a comma, quote or line break, doubling any inner quotes. */
export function escapeCsvField(value: string): string {
  return /[,"\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Render movements as CSV with a header row. Rows keep the order they are given in. */
export function movementsToCsv(rows: Movement[]): string {
  const lines = rows.map((m) =>
    [
      String(m.id),
      String(m.product_id),
      m.type,
      String(m.quantity_change),
      String(m.quantity_after),
      neutralizeFormula(m.reason ?? ''),
      neutralizeFormula(m.created_by == null ? '' : String(m.created_by)),
      m.created_at,
    ]
      .map(escapeCsvField)
      .join(','),
  );
  return [CSV_HEADER, ...lines].map((line) => `${line}\n`).join('');
}
