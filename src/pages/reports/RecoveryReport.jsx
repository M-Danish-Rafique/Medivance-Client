import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { formatDatePKT, todayPKT } from '../../utils/dateUtils';
import {
  DateRangeFields, EmptyResult, FilterCard, ReportPlaceholder, ResultHead, SearchableMultiSelect, Segmented, StatTiles,
  money, periodText, plural, rangeError, sumMoney, toPaisa, useReport,
} from './reportUi';

// ─── Recovery Report ───────────────────────────────────────────────────────
// One tab, two views over the same filters (Period and Delivery By):
//
//   Detailed  every recovery entry in the period (by recovery date): what
//             the invoice still owed before it, the discount, returns and
//             cash it settled, and what it left pending. An invoice
//             recovered in several entries has several rows.
//   Summary   the same entries, one row per Delivery By: Gross Sale (what
//             the invoices owed when the period began), Return, Net Sale,
//             Discount, Recovered and Balance Due. Its totals equal the
//             Detailed view's for the same filters.
//
// The person is always the INVOICE's Delivery By (sales.delivery_by, the
// only place it is stored). Every figure is worked out on the server
// (server/routes/reports.js fetchRecoveryReportData / fetchRecoverySummaryData).
// Switching view keeps the filters; selecting a name in the Summary opens
// the Detailed view for that person.

export const RECOVERY_VIEWS = [
  { key: 'detailed', label: 'Detailed', icon: 'list_alt' },
  { key: 'summary', label: 'Summary', icon: 'groups' },
];

const DETAILED_INFO = (
  <>
    <p>One row per recovery entry dated in the period. <b>Pending before</b> is what the invoice still owed just before the entry — its total less the discount, returns and cash of every earlier entry, including entries before the From date. <b>Pending after</b> is what it owed once the entry was recorded.</p>
    <p>An invoice recovered in several entries has several rows; the totals count each invoice once (pending before its first entry here, after its last). <b>Delivery By</b> keeps only invoices with that Delivery By.</p>
  </>
);
const SUMMARY_INFO = (
  <>
    <p>One row per Delivery By, covering every recovery entry dated in the period on invoices with that Delivery By. <b>Gross Sale</b> is what those invoices still owed when the period began: the invoice total, unless part of it was recovered earlier.</p>
    <p><b>Net Sale</b> is Gross Sale less returns. <b>Balance Due</b> is what remains after the discount and the amount recovered; an amount in brackets is owed back to customers. The totals equal the Detailed view&rsquo;s for the same filters. Select a name to see its entries.</p>
  </>
);

/** 1,234.50, or (1,234.50) when negative. */
const signed = (n) => (Number(n) < 0 ? `(${money(Math.abs(Number(n)))})` : money(n));
const fileName = (base, p) => (p?.from_date && p?.to_date
  ? `${base}-${p.from_date}-to-${p.to_date}.pdf`
  : `${base}.pdf`);

export default function RecoveryReport({ lookups, view, onViewChange }) {
  const { deliveryStaff } = lookups;
  const [from, setFrom] = useState(() => todayPKT());
  const [to, setTo] = useState(() => todayPKT());
  const [deliveryIds, setDeliveryIds] = useState([]);
  const detailed = useReport('/reports/recovery-report', 'The Recovery Report could not be produced. Try again.');
  const summary = useReport('/reports/recovery-report/summary', 'The Recovery Summary could not be produced. Try again.');
  const isSummary = view === 'summary';
  const active = isSummary ? summary : detailed;

  const paramsFor = (f, t, ids) => ({ from_date: f, to_date: t, delivery_ids: ids.join(',') });
  const runView = (v, f, t, ids) => {
    const err = rangeError(f, t, false);
    if (err) { toast.error(err); return; }
    (v === 'summary' ? summary : detailed).run(paramsFor(f, t, ids));
  };
  const generate = () => runView(view, from, to, deliveryIds);

  // Switching view keeps the filters; if a report is already on screen, the
  // other view is produced straight away for the same filters.
  const changeView = (v) => {
    if (v === view) return;
    const hasReport = !!(detailed.data || summary.data);
    onViewChange(v);
    if (hasReport) runView(v, from, to, deliveryIds);
  };

  // From a Summary row to that person's entries, for the dates the Summary
  // on screen was produced with.
  const openEntries = (row) => {
    const f = summary.params?.from_date || '';
    const t = summary.params?.to_date || '';
    const ids = [String(row.delivery_by)];
    setFrom(f); setTo(t); setDeliveryIds(ids);
    onViewChange('detailed');
    runView('detailed', f, t, ids);
  };

  // The picker lists active people (GET /employees is Active-only). Anyone a
  // report on screen names who is not among them (deactivated since) is added
  // as "Name (inactive)", so history stays reachable, including the
  // Summary → Detailed step for that person.
  const people = new Map(deliveryStaff.map(e => [String(e.id), e.name]));
  const inactive = new Map();
  [...(summary.data?.rows || []), ...(detailed.data?.rows || [])].forEach(r => {
    if (r.delivery_by === null || r.delivery_by === undefined) return;
    const key = String(r.delivery_by);
    if (!people.has(key) && !inactive.has(key)) inactive.set(key, r.delivery_by_name || `Employee #${key}`);
  });
  const options = [
    ...deliveryStaff.map(e => ({ value: String(e.id), label: e.name })),
    ...[...inactive].map(([value, name]) => ({ value, label: `${name} (inactive)` })),
  ].sort((a, b) => a.label.localeCompare(b.label));
  const nameOf = (id) => people.get(String(id)) || inactive.get(String(id)) || `Employee #${id}`;
  const deliveryText = (p) => {
    const ids = String(p?.delivery_ids || '').split(',').filter(Boolean);
    if (!ids.length) return null;
    const names = ids.map(nameOf);
    return `Delivery By: ${names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ')}`;
  };

  const head = {
    stale: !!active.data && !active.isCurrent(paramsFor(from, to, deliveryIds)),
    onRefresh: generate,
    refreshing: active.loading,
    meta: [periodText(active.params), deliveryText(active.params)].filter(Boolean).join(' · '),
  };

  return (
    <>
      <FilterCard
        title="Recovery Report"
        description={isSummary
          ? 'What each Delivery By recovered in the period, with the sales, returns, discounts and balance behind it.'
          : 'Every recovery entry in the period: cash collected, discounts, returns and what is still pending.'}
        info={isSummary ? SUMMARY_INFO : DETAILED_INFO}
        toolbar={<Segmented value={view} onChange={changeView} options={RECOVERY_VIEWS} ariaLabel="Recovery Report view" />}
        onGenerate={generate}
        loading={active.loading}
      >
        <DateRangeFields withToday from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        <div className="form-group rp-f-wide">
          <label className="form-label">Delivery By</label>
          <SearchableMultiSelect
            icon="filter_alt"
            allLabel="All"
            options={options}
            value={deliveryIds}
            onChange={setDeliveryIds}
            placeholder="Search Delivery By…"
          />
        </div>
      </FilterCard>

      {!isSummary && (detailed.data
        ? <Detailed rows={detailed.data.rows || []} head={head}
            onDownload={() => detailed.download(fileName('recovery-report', detailed.params))} />
        : <ReportPlaceholder loading={detailed.loading} icon="account_balance_wallet" />)}
      {isSummary && (summary.data
        ? <Summary data={summary.data} head={head} onOpen={openEntries}
            onDownload={() => summary.download(fileName('recovery-summary', summary.params))} />
        : <ReportPlaceholder loading={summary.loading} icon="groups" />)}
      <style dangerouslySetInnerHTML={{ __html: RECOVERY_STYLES }} />
    </>
  );
}

// ── Detailed view ──────────────────────────────────────────────────────────
function Detailed({ rows, head, onDownload }) {
  // Per invoice: pending before its first entry here, and after its last.
  // Adding every row's pending would count an invoice once per entry.
  const first = new Map(), last = new Map();
  rows.forEach(r => {
    if (!first.has(r.sale_id)) first.set(r.sale_id, r);
    last.set(r.sale_id, r);
  });
  const invoices = first.size;
  const opening = [...first.values()].reduce((s, r) => s + toPaisa(r.gross_amount), 0) / 100;
  const closing = [...last.values()].reduce((s, r) => s + toPaisa(r.net_pending), 0) / 100;
  const t = {
    disc: sumMoney(rows, r => r.discount),
    ret: sumMoney(rows, r => r.return_amount),
    rec: sumMoney(rows, r => r.recovered_amount),
  };

  return (
    <div className="card">
      <ResultHead
        {...head}
        onDownload={onDownload}
        title={`${plural(rows.length, 'recovery entry', 'recovery entries')} · ${plural(invoices, 'invoice')}`}
      />
      {rows.length > 0 && (
        <StatTiles items={[
          { label: 'Pending before', value: money(opening), sub: 'on these invoices' },
          { label: 'Discount', value: money(t.disc) },
          { label: 'Returns', value: money(t.ret) },
          { label: 'Recovered', value: money(t.rec), tone: 'good', strong: true },
          { label: 'Still pending', value: money(closing), tone: closing > 0.005 ? 'warn' : undefined, sub: 'after these entries' },
        ]} />
      )}
      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyResult title="No recoveries in the selected period" hint="Try widening the date range or clearing the Delivery By selection." />
        ) : (
          <table className="report-table">
            <thead>
              <tr>
                <th style={{ width: '5%' }}>Sr</th>
                <th style={{ width: '10%' }}>Date</th>
                <th style={{ width: '11%' }}>Invoice No</th>
                <th>Customer</th>
                <th className="num" style={{ width: '12%' }}>Pending Before</th>
                <th className="num" style={{ width: '10%' }}>Discount</th>
                <th className="num" style={{ width: '10%' }}>Return</th>
                <th className="num" style={{ width: '11%' }}>Recovered</th>
                <th className="num" style={{ width: '12%' }}>Pending After</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id}>
                  <td>{i + 1}</td>
                  <td>{formatDatePKT(row.date)}</td>
                  <td className="mono">{row.invoice_no}</td>
                  <td style={{ fontWeight: 600 }}>{row.customer_name}</td>
                  <td className="num">{money(row.gross_amount)}</td>
                  <td className="num">{parseFloat(row.discount) > 0 ? money(row.discount) : '—'}</td>
                  <td className="num">{parseFloat(row.return_amount) > 0 ? money(row.return_amount) : '—'}</td>
                  <td className="num">{money(row.recovered_amount)}</td>
                  <td className={`num strong ${parseFloat(row.net_pending) > 0.005 ? 'rp-warn' : ''}`}>{money(row.net_pending)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} className="report-tfoot-label">Total (pending per invoice)</td>
                <td className="report-tfoot-num">{money(opening)}</td>
                <td className="report-tfoot-num">{money(t.disc)}</td>
                <td className="report-tfoot-num">{money(t.ret)}</td>
                <td className="report-tfoot-num">{money(t.rec)}</td>
                <td className="report-tfoot-num">{money(closing)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

// ── Summary view ───────────────────────────────────────────────────────────
function Summary({ data, head, onOpen, onDownload }) {
  const { rows, totals: t } = data;
  const balanceTone = (n) => (Number(n) > 0.005 ? 'rp-warn' : Number(n) < -0.005 ? 'rp-neg' : '');
  return (
    <div className="card">
      <ResultHead
        {...head}
        onDownload={onDownload}
        title={`Recovery Summary · ${plural(t.invoices, 'invoice')} · ${plural(t.entries, 'recovery entry', 'recovery entries')}`}
      />
      {rows.length > 0 && (
        <StatTiles items={[
          { label: 'Gross Sale', value: signed(t.gross_sale), sub: 'due at period start' },
          { label: 'Returns', value: money(t.return_amount) },
          { label: 'Net Sale', value: signed(t.net_sale) },
          { label: 'Discount', value: money(t.discount) },
          { label: 'Recovered', value: money(t.recovered_amount), tone: 'good', strong: true },
          { label: 'Balance Due', value: signed(t.balance_due), tone: t.balance_due > 0.005 ? 'warn' : undefined },
        ]} />
      )}
      <div className="table-wrap">
        {rows.length === 0 ? (
          <EmptyResult title="No recoveries in the selected period" hint="Try widening the date range or clearing the Delivery By selection." />
        ) : (
          <table className="report-table">
            <thead>
              <tr>
                <th style={{ width: '5%' }}>Sr</th>
                <th>Delivery By</th>
                <th className="num" style={{ width: '8%' }}>Invoices</th>
                <th className="num" style={{ width: '12%' }}>Gross Sale</th>
                <th className="num" style={{ width: '10%' }}>Return</th>
                <th className="num" style={{ width: '12%' }}>Net Sale</th>
                <th className="num" style={{ width: '10%' }}>Discount</th>
                <th className="num" style={{ width: '12%' }}>Recovered</th>
                <th className="num" style={{ width: '12%' }}>Balance Due</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.delivery_by ?? 'none'}>
                  <td>{i + 1}</td>
                  <td style={{ fontWeight: 600 }}>
                    {row.delivery_by === null ? (
                      <span className="rc-unassigned" title="Invoices with no Delivery By">Not assigned</span>
                    ) : (
                      <button type="button" className="rc-name-btn" onClick={() => onOpen(row)}
                        title={`Show ${row.delivery_by_name}'s recovery entries`}>
                        {row.delivery_by_name}
                      </button>
                    )}
                  </td>
                  <td className="num">{Number(row.invoices).toLocaleString('en-PK')}</td>
                  <td className="num">{signed(row.gross_sale)}</td>
                  <td className="num">{parseFloat(row.return_amount) > 0 ? money(row.return_amount) : '—'}</td>
                  <td className="num">{signed(row.net_sale)}</td>
                  <td className="num">{parseFloat(row.discount) > 0 ? money(row.discount) : '—'}</td>
                  <td className="num strong">{money(row.recovered_amount)}</td>
                  <td className={`num strong ${balanceTone(row.balance_due)}`}>{signed(row.balance_due)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} className="report-tfoot-label">Total</td>
                <td className="report-tfoot-num">{Number(t.invoices).toLocaleString('en-PK')}</td>
                <td className="report-tfoot-num">{signed(t.gross_sale)}</td>
                <td className="report-tfoot-num">{money(t.return_amount)}</td>
                <td className="report-tfoot-num">{signed(t.net_sale)}</td>
                <td className="report-tfoot-num">{money(t.discount)}</td>
                <td className="report-tfoot-num">{money(t.recovered_amount)}</td>
                <td className="report-tfoot-num">{signed(t.balance_due)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

const RECOVERY_STYLES = `
  .rc-name-btn {
    background: transparent; border: 0; padding: 0; font: inherit; font-weight: 600; color: var(--navy);
    cursor: pointer; text-align: left; text-decoration: underline; text-decoration-color: var(--gray-300);
    text-underline-offset: 3px;
  }
  .rc-name-btn:hover { color: var(--blue); text-decoration-color: currentColor; }
  .rc-name-btn:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; border-radius: 2px; }
  .rc-unassigned { color: var(--gray-500); font-style: italic; font-weight: 500; }
`;
