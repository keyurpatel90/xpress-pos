import { NextResponse } from 'next/server';
import { HttpError, fail, requireUser } from '@/lib/auth';
import { assertReportsEnabled, executeReport } from '@/lib/reports/service';
import { fmtValue, fmtMoney, fmtNumber, fmtPercent, changePct } from '@/lib/reports/format';
import type { Row, ValueFormat } from '@/lib/reports/types';

export const dynamic = 'force-dynamic';

function exportCell(value: unknown, format: ValueFormat | undefined): string {
  if (value === null || value === undefined) return '';
  if (format === 'currency') return (Math.round(Number(value) * 100) / 100).toFixed(2);
  if (format === 'number') return String(Number(value));
  if (format === 'decimal') return Number(value).toFixed(1);
  if (format === 'minutes') return Number(value).toFixed(1);
  if (format === 'percent') return `${Number(value).toFixed(1)}%`;
  if (format === 'duration') return fmtValue(Number(value), 'duration');
  return String(value);
}

function csvLine(cells: string[]) {
  return cells.map((c) => {
    const s = String(c ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',');
}

function htmlEscape(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function GET(request: Request) {
  try {
    const { sb, profile } = await requireUser(['owner']);
    await assertReportsEnabled(sb);
    const url = new URL(request.url);
    const format = url.searchParams.get('format') === 'xls' ? 'xls' : 'csv';
    url.searchParams.set('all', '1');
    url.searchParams.delete('page');
    url.searchParams.delete('pageSize');
    const { result, dataset } = await executeReport(sb, profile, url.searchParams);
    const currency = result.currency;

    const metaRows: [string, string][] = [
      ['Report', result.title],
      ['Restaurant', String(dataset.restaurant.name)],
      ['Period', result.period.label],
      ['Timezone', result.period.tz],
      ['Previous period', result.previous ? result.previous.label : '—'],
      ['Filters', result.filters.length ? result.filters.map((f) => `${f.key}: ${f.label}`).join('; ') : 'None'],
      ['Generated', new Date(result.generatedAt).toLocaleString('en-IN', { timeZone: result.period.tz })],
      ['Currency', currency],
      ['Note', 'Revenue counts settled (paid) bills only. Cancellations are valued from voided item lines.'],
    ];
    if (result.unavailable) metaRows.push(['Unavailable', `${result.unavailable.dependency}: ${result.unavailable.message}`]);

    const kpiRows = result.kpis.map((k) => {
      const cur = k.unavailable ? k.unavailable : k.value === null ? '—' : format === 'xls' ? fmtValue(k.value, k.format, currency) : exportCell(k.value, k.format);
      const prev = k.previous === null || k.previous === undefined ? '—' : format === 'xls' ? fmtValue(k.previous, k.format, currency) : exportCell(k.previous, k.format);
      let delta = '—';
      if (k.delta !== null && k.delta !== undefined) delta = k.deltaUnit === 'pp' ? `${k.delta > 0 ? '+' : ''}${k.delta.toFixed(1)} pp` : `${k.delta > 0 ? '+' : ''}${k.delta.toFixed(1)}%`;
      return [k.label, cur, prev, delta, k.help];
    });

    const filename = `${result.id}-${result.period.from}-to-${result.period.to}`;

    if (format === 'csv') {
      const lines: string[] = [];
      for (const [k, v] of metaRows) lines.push(csvLine([k, v]));
      lines.push('');
      lines.push(csvLine(['Key metrics']));
      lines.push(csvLine(['Metric', 'Current', 'Previous', 'Change', 'Definition']));
      for (const row of kpiRows) lines.push(csvLine(row));
      for (const table of result.tables) {
        lines.push('');
        lines.push(csvLine([table.title ?? table.key]));
        if (table.description) lines.push(csvLine([table.description]));
        lines.push(csvLine(table.columns.map((c) => c.label)));
        for (const r of table.rows) lines.push(csvLine(table.columns.map((c) => exportCell(r[c.key], c.format))));
        if (table.totals) {
          lines.push(csvLine(table.columns.map((c, i) => {
            if (i === 0) return 'Total';
            const v = table.totals?.[c.key];
            return v === undefined || v === null ? '' : exportCell(v, c.format);
          })));
        }
        if (table.note) lines.push(csvLine(['Note', table.note]));
      }
      if (result.notes.length) {
        lines.push('');
        lines.push(csvLine(['Notes']));
        for (const n of result.notes) lines.push(csvLine([n]));
      }
      const body = `\uFEFF${lines.join('\r\n')}\r\n`;
      return new NextResponse(body, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    // Excel-compatible HTML workbook (.xls) that opens directly in Excel, Numbers and Sheets.
    const parts: string[] = [];
    parts.push('<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><style>');
    parts.push('table{border-collapse:collapse;margin-bottom:18px;} td,th{border:1px solid #cbd5e1;padding:4px 8px;font-family:Calibri,Arial,sans-serif;font-size:11pt;vertical-align:top;} th{background:#f1f5f9;font-weight:bold;text-align:left;} h2{font-family:Calibri,Arial,sans-serif;font-size:14pt;}');
    parts.push('</style></head><body>');
    parts.push(`<h2>${htmlEscape(result.title)}</h2>`);
    if (result.description) parts.push(`<p>${htmlEscape(result.description)}</p>`);
    parts.push('<table>');
    for (const [k, v] of metaRows) parts.push(`<tr><th>${htmlEscape(k)}</th><td>${htmlEscape(v)}</td></tr>`);
    parts.push('</table>');
    parts.push('<h2>Key metrics</h2><table><tr><th>Metric</th><th>Current</th><th>Previous</th><th>Change</th><th>Definition</th></tr>');
    for (const row of kpiRows) parts.push(`<tr>${row.map((c) => `<td>${htmlEscape(c)}</td>`).join('')}</tr>`);
    parts.push('</table>');
    for (const table of result.tables) {
      parts.push(`<h2>${htmlEscape(table.title ?? table.key)}</h2>`);
      if (table.description) parts.push(`<p>${htmlEscape(table.description)}</p>`);
      parts.push(`<table><tr>${table.columns.map((c) => `<th>${htmlEscape(c.label)}</th>`).join('')}</tr>`);
      for (const r of table.rows) {
        parts.push(`<tr>${table.columns.map((c) => `<td>${htmlEscape(exportCell(r[c.key], c.format))}</td>`).join('')}</tr>`);
      }
      if (table.totals) {
        parts.push(`<tr>${table.columns.map((c, i) => {
          if (i === 0) return '<th>Total</th>';
          const v = table.totals?.[c.key];
          return `<th>${v === undefined || v === null ? '' : htmlEscape(exportCell(v, c.format))}</th>`;
        }).join('')}</tr>`);
      }
      parts.push('</table>');
    }
    if (result.notes.length) {
      parts.push('<h2>Notes</h2><ul>');
      for (const n of result.notes) parts.push(`<li>${htmlEscape(n)}</li>`);
      parts.push('</ul>');
    }
    parts.push('</body></html>');

    return new NextResponse(parts.join(''), {
      headers: {
        'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}.xls"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return fail(error);
  }
}

void HttpError; void fmtMoney; void fmtNumber; void fmtPercent; void changePct;
export type ExportRow = Row;
