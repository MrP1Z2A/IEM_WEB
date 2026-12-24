import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Building2, CircleDollarSign, FileText, LogOut, Plus, Printer, RefreshCw, Save, Search, ShieldCheck, Tags, X,
} from 'lucide-react';
import logoIem from '../sms/src/LOGO_IEM.png';
import { btn, btnGhost, btnPrimary, ConsoleLoading, ConsoleLogin, inputCls, useConsoleSession, type ConsoleKind } from './consoleShared';
import { FEATURE_LABELS, featureColumn, hasFeature, isAddOn, packageIncludes, toggleableFeatures, type FeatureKey, type SchoolPlan } from '../shared/packages/packages';
import {
  ownerApi, formatMMK, invoiceTotals, type Adjustment, PACKAGE_KEYS, PACKAGE_LABELS, METHOD_LABELS,
  type BillLine, type Invoice, type PackageKey, type Payment, type PayMethod, type PriceList, type SchoolDetail, type SchoolRow,
  type SchoolState, type Subscription,
} from './ownerApi';

const STATE_STYLE: Record<SchoolState, { label: string; cls: string }> = {
  active: { label: 'Paid', cls: 'bg-emerald-100 text-emerald-800' },
  trial: { label: 'Trial', cls: 'bg-sky-100 text-sky-800' },
  grace: { label: 'Grace', cls: 'bg-amber-100 text-amber-800' },
  overdue: { label: 'Overdue', cls: 'bg-red-100 text-red-800' },
  suspended: { label: 'Suspended', cls: 'bg-slate-200 text-slate-700' },
  no_date: { label: 'No paid-until date', cls: 'bg-slate-100 text-slate-600' },
};

const thisMonth = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);

const StateBadge: React.FC<{ state: SchoolState }> = ({ state }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATE_STYLE[state]?.cls ?? ''}`}>
    {STATE_STYLE[state]?.label ?? state}
  </span>
);

const Card: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode }> = ({ title, children, right }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="mb-4 flex items-center justify-between gap-2">
      <h2 className="text-base font-bold text-slate-900">{title}</h2>
      {right}
    </div>
    {children}
  </section>
);


const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const num0 = (n: number | null | undefined) => Math.round(Number(n || 0)).toLocaleString('en-US');

/** The invoice layout from the 2026 price list's "Invoice Design Sample". */
function invoiceHtml(inv: Invoice, school: SchoolRow) {
  const items = inv.lines.filter((l) => !l.kind);
  const tax = inv.lines.filter((l) => l.kind === 'tax');
  const discount = inv.lines.filter((l) => l.kind === 'discount');
  const subtotal = items.reduce((n, l) => n + l.amount, 0);
  const itemRows = items.map((l, i) => {
    const qty = l.qty ?? 1;
    const price = l.price ?? l.amount;
    return `<tr><td class="c">${i + 1}</td><td>${escapeHtml(l.label)}</td><td class="r">${escapeHtml(String(qty))}</td>`
      + `<td class="r">${num0(price)}</td><td class="r">${num0(l.amount)}</td></tr>`;
  }).join('');
  const sumRow = (label: string, value: string, cls = '') =>
    `<tr class="sum ${cls}"><td></td><td></td><td></td><td class="r">${escapeHtml(label)}</td><td class="r">${escapeHtml(value)}</td></tr>`;
  const adj = (lines: BillLine[], name: string) =>
    lines.length ? lines.map((l) => sumRow(l.pct ? `${name} ${l.pct}%` : name, num0(l.amount))).join('') : sumRow(name, '-');
  return `<!DOCTYPE html><html><head><title>Invoice ${inv.number}</title><style>
    body{font-family:Helvetica,Arial,sans-serif;color:#0f172a;margin:40px}
    h1{margin:0 0 6px;font-size:30px;font-weight:800} .muted{color:#64748b}
    .head{display:flex;justify-content:space-between;align-items:flex-start;gap:24px}
    table{width:100%;border-collapse:collapse;margin-top:24px;font-size:14px}
    th{background:#00a3ff;color:#fff;text-align:left;padding:8px;font-weight:600}
    td{padding:8px;border:1px solid #e2e8f0} tbody tr:nth-child(even) td{background:#f8fafc}
    .r{text-align:right} .c{text-align:center} .sum td{background:#f8fafc}
    .grand td{font-weight:800;font-size:16px}
    .stamp{display:inline-block;margin-top:16px;padding:4px 12px;border-radius:999px;font-weight:700;background:${inv.status === 'paid' ? '#d1fae5' : inv.status === 'void' ? '#e2e8f0' : '#fef3c7'}}
  </style></head><body>
    <div class="head"><div><h1>Invoice</h1><div class="muted">IEM · No. ${inv.number}</div></div>
      <div class="r muted">Month: ${escapeHtml(inv.period)}<br>Issued: ${escapeHtml(inv.created_at.slice(0, 10))}</div></div>
    <p><strong>Bill to:</strong> ${escapeHtml(school.name)}${school.email ? `<br>${escapeHtml(school.email)}` : ''}${school.phone ? `<br>${escapeHtml(school.phone)}` : ''}</p>
    <table><thead><tr><th class="c" style="width:40px">No</th><th>Description</th><th class="r" style="width:70px">Qty</th><th class="r" style="width:120px">Price</th><th class="r" style="width:130px">Amount</th></tr></thead>
    <tbody>${itemRows}${sumRow('Total', num0(subtotal))}${adj(tax, 'Tax')}${adj(discount, 'Discount')}${sumRow('Total Amount', `${num0(inv.total_mmk)} MMK`, 'grand')}</tbody></table>
    <div class="stamp">${inv.status.toUpperCase()}</div>
    <p class="muted" style="margin-top:32px">Pay by KBZPay, WavePay, bank transfer or cash. Thank you.</p>
    <script>window.onload=function(){window.print()}</script>
  </body></html>`;
}

function printInvoice(inv: Invoice, school: SchoolRow) {
  const w = window.open('', '_blank', 'width=900,height=1000');
  if (!w) return;
  w.document.write(invoiceHtml(inv, school));
  w.document.close();
}

// ---------------------------------------------------------------------------
// School detail
// ---------------------------------------------------------------------------
type RunFn = (fn: () => Promise<SchoolDetail>, okText: string) => Promise<boolean>;
type Msg = { ok: boolean; text: string } | null;

const StatusLine: React.FC<{ msg: Msg }> = ({ msg }) =>
  msg ? (
    <p role="status" className={`rounded-lg px-4 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>
  ) : null;

const AddonToggle: React.FC<{
  label: string; price?: number; included: boolean; checked: boolean; onChange: (v: boolean) => void;
}> = ({ label, price, included, checked, onChange }) => (
  <label className="flex items-center gap-2">
    <input type="checkbox" disabled={included} checked={included || checked} onChange={(e) => onChange(e.target.checked)} />
    {label} {included ? <em className="text-slate-500">(included)</em> : <span className="text-slate-500">{formatMMK(price)}</span>}
  </label>
);

const AddonCount: React.FC<{ value?: number; onChange: (v: number) => void; children: React.ReactNode }> = ({ value, onChange, children }) => (
  <label className="flex items-center gap-2">
    <input type="number" min={0} className="w-20 rounded border border-slate-300 px-2 py-1" value={value ?? 0}
      onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))} />
    {children}
  </label>
);

const AddonsBox: React.FC<{ sub: Subscription; prices: PriceList | null; setAddon: (k: keyof Subscription['addons'], v: boolean | number) => void }> = ({
  sub, prices, setAddon,
}) => {
  const addons = prices?.addons;
  const included = (key: 'parent_portal' | 'student_service') => Boolean(addons?.[key]?.included_in?.includes(sub.package));
  return (
    <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
      {(['parent_portal', 'student_service'] as const).map((key) => (
        <AddonToggle key={key} label={addons?.[key]?.label ?? key} price={addons?.[key]?.price} included={included(key)}
          checked={Boolean(sub.addons[key])} onChange={(v) => setAddon(key, v)} />
      ))}
      <AddonCount value={sub.addons.extra_storage} onChange={(v) => setAddon('extra_storage', v)}>
        × Extra Storage (50 GB, {formatMMK(addons?.extra_storage?.price)} each)
      </AddonCount>
    </div>
  );
};

const PackageFeatures: React.FC<{
  sub: Subscription; setSub: React.Dispatch<React.SetStateAction<Subscription>>; students: number; rate: number;
}> = ({ sub, setSub, students, rate }) => {
  const pkg = featureColumn(sub.package, sub.edition);
  const plan: SchoolPlan = { package: sub.package, edition: sub.edition, addons: { ...sub.addons } };
  const features = toggleableFeatures(pkg);
  const step = rate * students;
  const toggle = (f: FeatureKey, on: boolean) =>
    setSub((s) => ({ ...s, addons: { ...s.addons, extras: { ...(s.addons.extras ?? {}), [f]: on } } }));
  const added = features.filter((f) => !packageIncludes(pkg, f) && hasFeature(plan, f));
  const removed = features.filter((f) => packageIncludes(pkg, f) && !hasFeature(plan, f));
  const change = (added.length - removed.length) * step;

  return (
    <div className="mt-4 rounded-xl border border-slate-200 p-3 text-sm">
      <h3 className="mb-1 font-bold text-slate-800">What this school sees</h3>
      <p className="mb-2 text-xs text-slate-500">
        Tick to show a feature, untick to hide it. Each change from the package is {formatMMK(rate)} × {students} students
        = {formatMMK(step)} a month (added: plus, removed: minus). Priced add-ons have their own boxes above.
      </p>
      <table className="w-full">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1">Feature</th><th>In package</th><th className="text-right">Bill</th></tr>
        </thead>
        <tbody>
          {features.map((f) => {
            const on = hasFeature(plan, f);
            const inPkg = packageIncludes(pkg, f);
            const diff = on === inPkg ? '' : on ? `+${formatMMK(step)}` : `−${formatMMK(step)}`;
            return (
              <tr key={f} className="border-t border-slate-100">
                <td className="py-1">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={on} onChange={(e) => toggle(f, e.target.checked)} />
                    <span className={on ? '' : 'text-slate-400 line-through'}>{FEATURE_LABELS[f]}</span>
                  </label>
                </td>
                <td className="text-xs text-slate-500">{inPkg ? 'Included' : isAddOn(pkg, f) ? 'Add on' : 'No (not in package)'}</td>
                <td className={`text-right text-xs font-semibold ${on && !inPkg ? 'text-amber-700' : 'text-emerald-700'}`}>{diff}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs font-semibold text-slate-700" role="status">
        {added.length + removed.length === 0
          ? 'Same as the package: no change to the bill.'
          : `${added.length} added, ${removed.length} removed: ${change >= 0 ? '+' : '−'}${formatMMK(Math.abs(change))} a month. Save to update the bill.`}
      </p>
    </div>
  );
};

const SubscriptionCard: React.FC<{
  sub: Subscription; setSub: React.Dispatch<React.SetStateAction<Subscription>>; prices: PriceList | null; students: number; busy: boolean; onSave: () => void;
}> = ({ sub, setSub, prices, students, busy, onSave }) => {
  const setAddon = (key: keyof Subscription['addons'], value: boolean | number) =>
    setSub((s) => ({ ...s, addons: { ...s.addons, [key]: value } }));
  const setEdition = (edition: Subscription['edition']) =>
    setSub((s) => ({ ...s, edition, package: edition === 'ssd' ? 'tutor' : s.package }));

  return (
    <Card title="Package and add-ons">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Edition
          <select className={inputCls} value={sub.edition} onChange={(e) => setEdition(e.target.value as Subscription['edition'])}>
            <option value="cloud">Cloud (online)</option>
            <option value="ssd">SSD (offline, own feature list)</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Package
          <select className={inputCls} value={sub.package} disabled={sub.edition === 'ssd'}
            onChange={(e) => setSub((s) => ({ ...s, package: e.target.value as PackageKey }))}>
            {PACKAGE_KEYS.map((k) => <option key={k} value={k}>{PACKAGE_LABELS[k]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Status
          <select className={inputCls} value={sub.status} onChange={(e) => setSub((s) => ({ ...s, status: e.target.value as Subscription['status'] }))}>
            <option value="trial">Trial</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Paid until
          <input type="date" className={inputCls} value={sub.paid_until ?? ''} onChange={(e) => setSub((s) => ({ ...s, paid_until: e.target.value || null }))} />
        </label>
      </div>
      {sub.edition === 'cloud' && <AddonsBox sub={sub} prices={prices} setAddon={setAddon} />}
      <PackageFeatures sub={sub} setSub={setSub} students={students} rate={prices?.feature_toggle?.per_student ?? 100} />
      <label className="mt-3 block text-sm font-medium text-slate-700">Notes
        <textarea rows={2} className={inputCls} value={sub.notes ?? ''} onChange={(e) => setSub((s) => ({ ...s, notes: e.target.value }))} />
      </label>
      <button type="button" disabled={busy} className={`${btnPrimary} mt-3`} onClick={onSave}>
        <Save size={16} /> Save
      </button>
    </Card>
  );
};

const lineAmount = (l: BillLine) => Math.round((Number(l.qty ?? 1) || 0) * (Number(l.price ?? l.amount) || 0));

const ExtraLineRow: React.FC<{ line: BillLine; onChange: (l: BillLine) => void; onRemove: () => void }> = ({ line, onChange, onRemove }) => {
  const set = (patch: Partial<BillLine>) => {
    const next = { ...line, ...patch };
    onChange({ ...next, amount: lineAmount(next) });
  };
  return (
    <div className="mt-2 flex items-center gap-2">
      <input aria-label="Item" placeholder="Item" className={inputCls} value={line.label} onChange={(e) => set({ label: e.target.value })} />
      <input aria-label="Qty" type="number" min={1} className={`${inputCls} w-20`} value={line.qty ?? 1} onChange={(e) => set({ qty: Number(e.target.value) || 0 })} />
      <span className="text-slate-400">×</span>
      <input aria-label="Price" type="number" className={`${inputCls} w-32`} value={line.price ?? line.amount} onChange={(e) => set({ price: Number(e.target.value) || 0 })} />
      <span className="w-32 text-right text-sm text-slate-600">{formatMMK(lineAmount(line))}</span>
      <button type="button" aria-label="Remove item" className="text-slate-400 hover:text-red-600" onClick={onRemove}><X size={16} /></button>
    </div>
  );
};

/** What the owner typed in a discount/tax box, as the database wants it. */
type AdjDraft = { mode: 'pct' | 'mmk'; value: string };
const adjValue = (a: AdjDraft): Adjustment => ({
  mode: a.mode,
  value: a.mode === 'pct' ? Math.min(100, Math.max(0, Number(a.value) || 0)) : Math.max(0, Math.round(Number(a.value) || 0)),
});
const EMPTY_ADJ: AdjDraft = { mode: 'pct', value: '' };
const adjLabel = (name: string, a: Adjustment) => (a.mode === 'pct' ? `${name} ${a.value}%` : name);

const AdjustmentBox: React.FC<{ label: string; value: AdjDraft; onChange: (v: AdjDraft) => void }> = ({ label, value, onChange }) => (
  <label className="text-sm text-slate-700">{label}
    <div className="flex items-center gap-1">
      <input type="number" min={0} step={value.mode === 'pct' ? '0.5' : '1000'} inputMode="decimal" aria-label={label} placeholder="0"
        className={`${inputCls} w-28`} value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} />
      <select aria-label={`${label} type`} className={`${inputCls} w-20`} value={value.mode}
        onChange={(e) => onChange({ ...value, mode: e.target.value as AdjDraft['mode'] })}>
        <option value="pct">%</option>
        <option value="mmk">MMK</option>
      </select>
    </div>
  </label>
);

const InvoicePreview: React.FC<{ subtotal: number; discount: Adjustment; tax: Adjustment }> = ({ subtotal, discount, tax }) => {
  const t = invoiceTotals(subtotal, discount, tax);
  if (!discount.value && !tax.value) return null;
  return (
    <table className="mt-3 w-full max-w-sm text-sm" aria-label="Invoice total preview">
      <tbody>
        <tr><td className="py-0.5 text-slate-600">Subtotal</td><td className="text-right">{formatMMK(t.subtotal)}</td></tr>
        {discount.value > 0 && <tr><td className="py-0.5 text-slate-600">{adjLabel('Discount', discount)}</td><td className="text-right text-emerald-700">−{formatMMK(t.discount)}</td></tr>}
        {tax.value > 0 && <tr><td className="py-0.5 text-slate-600">{adjLabel('Tax', tax)}</td><td className="text-right">+{formatMMK(t.tax)}</td></tr>}
        <tr className="border-t border-slate-200 font-bold"><td className="pt-1">Invoice total</td><td className="pt-1 text-right">{formatMMK(t.total)}</td></tr>
      </tbody>
    </table>
  );
};

const InvoiceMaker: React.FC<{ schoolId: string; sub: Subscription; prices: PriceList | null; monthly: number; busy: boolean; run: RunFn }> = ({
  schoolId, sub, prices, monthly, busy, run,
}) => {
  const [period, setPeriod] = useState(thisMonth);
  const [extra, setExtra] = useState<BillLine[]>([]);
  const [discount, setDiscount] = useState<AdjDraft>(EMPTY_ADJ);
  const [tax, setTax] = useState<AdjDraft>(EMPTY_ADJ);
  const training = prices?.services?.[sub.package]?.onsite_training ?? 0;
  const add = (label: string, price: number) => setExtra((x) => [...x, { label, qty: 1, price, amount: price }]);
  const subtotal = monthly + extra.reduce((n, l) => n + (l.label.trim() ? lineAmount(l) : 0), 0);
  const create = async () => {
    const lines = extra.map((l) => ({ ...l, amount: lineAmount(l) }));
    const ok = await run(() => ownerApi.createInvoice(schoolId, period, lines, adjValue(discount), adjValue(tax)), `Invoice for ${period} created.`);
    if (ok) { setExtra([]); setDiscount(EMPTY_ADJ); setTax(EMPTY_ADJ); }
  };

  return (
    <div className="mt-5 border-t border-slate-200 pt-4">
      <h3 className="mb-2 text-sm font-bold text-slate-800">Make an invoice</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm text-slate-700">Month
          <input type="month" className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)} />
        </label>
        {training > 0 && <button type="button" className={btnGhost} onClick={() => add('On site training (one time)', training)}>+ On-site training</button>}
        <button type="button" className={btnGhost} onClick={() => add('Travel', 0)}>+ Travel</button>
        {sub.edition === 'ssd' && (
          <button type="button" className={btnGhost} onClick={() => add('SMS + SSD lifetime (one time)', prices?.ssd?.once ?? 400000)}>+ SSD lifetime</button>
        )}
        <button type="button" className={btnGhost} onClick={() => add('', 0)}><Plus size={14} /> Other item</button>
      </div>
      {extra.map((l, i) => (
        <ExtraLineRow key={i} line={l}
          onChange={(nl) => setExtra((x) => x.map((y, j) => (j === i ? nl : y)))}
          onRemove={() => setExtra((x) => x.filter((_, j) => j !== i))} />
      ))}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <AdjustmentBox label="Discount" value={discount} onChange={setDiscount} />
        <AdjustmentBox label="Tax" value={tax} onChange={setTax} />
        <p className="pb-2 text-xs text-slate-500">Discount comes off the whole invoice; tax is added after the discount.</p>
      </div>
      <InvoicePreview subtotal={subtotal} discount={adjValue(discount)} tax={adjValue(tax)} />
      <button type="button" disabled={busy} className={`${btnPrimary} mt-3`} onClick={create}>
        <FileText size={16} /> Create invoice
      </button>
    </div>
  );
};

const BillCard: React.FC<{ quote: SchoolRow['quote']; children: React.ReactNode }> = ({ quote, children }) => (
  <Card title="Monthly bill now" right={<span className="text-sm text-slate-500">{quote.students} students · {quote.tier}</span>}>
    <table className="w-full text-sm">
      <tbody>
        {quote.lines.map((l, i) => (
          <tr key={i} className="border-b border-slate-100">
            <td className="py-2">{l.label}</td>
            <td className="py-2 text-right text-xs text-slate-500">{l.qty != null && l.price != null ? `${l.qty} × ${l.price.toLocaleString('en-US')}` : ''}</td>
            <td className="py-2 text-right">{formatMMK(l.amount)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td className="pt-3 font-bold" colSpan={2}>Total per month</td><td className="pt-3 text-right text-lg font-bold">{formatMMK(quote.total)}</td></tr></tfoot>
    </table>
    <p className="mt-2 text-xs text-slate-500">Uses the saved package. Press Save first after changing it. Students are counted live.</p>
    {children}
  </Card>
);

const INVOICE_STATUS_CLS: Record<Invoice['status'], string> = {
  paid: 'bg-emerald-100 text-emerald-800',
  void: 'bg-slate-200 text-slate-600',
  unpaid: 'bg-amber-100 text-amber-800',
};

const InvoiceRow: React.FC<{ inv: Invoice; school: SchoolRow; onPay: (id: string) => void; onVoid: (inv: Invoice) => void }> = ({
  inv, school, onPay, onVoid,
}) => (
  <tr className="border-t border-slate-100">
    <td className="py-2">{inv.number}</td>
    <td>{inv.period}</td>
    <td className="text-right">{formatMMK(inv.total_mmk)}</td>
    <td className="pl-4"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${INVOICE_STATUS_CLS[inv.status]}`}>{inv.status}</span></td>
    <td className="space-x-2 whitespace-nowrap text-right">
      <button type="button" aria-label={`Print invoice ${inv.number}`} className="text-slate-500 hover:text-slate-900" onClick={() => printInvoice(inv, school)}><Printer size={16} /></button>
      {inv.status === 'unpaid' && (
        <>
          <button type="button" className="text-xs font-semibold text-emerald-700 hover:underline" onClick={() => onPay(inv.id)}>Record payment</button>
          <button type="button" className="text-xs font-semibold text-slate-500 hover:text-red-600" onClick={() => onVoid(inv)}>Void</button>
        </>
      )}
    </td>
  </tr>
);

const InvoicesCard: React.FC<{ invoices: Invoice[]; school: SchoolRow; onPay: (id: string) => void; onVoid: (inv: Invoice) => void }> = ({
  invoices, school, onPay, onVoid,
}) => (
  <Card title="Invoices">
    {invoices.length === 0 ? <p className="text-sm text-slate-500">No invoices yet.</p> : (
      <table className="w-full text-sm">
        <thead><tr className="text-left text-slate-500"><th className="py-1">#</th><th>Month</th><th className="text-right">Total</th><th className="pl-4">Status</th><th /></tr></thead>
        <tbody>{invoices.map((inv) => <InvoiceRow key={inv.id} inv={inv} school={school} onPay={onPay} onVoid={onVoid} />)}</tbody>
      </table>
    )}
  </Card>
);

const PastPayments: React.FC<{ payments: Payment[] }> = ({ payments }) =>
  payments.length === 0 ? null : (
    <div className="mt-5 border-t border-slate-200 pt-3">
      <h3 className="mb-2 text-sm font-bold text-slate-800">Past payments</h3>
      <ul className="space-y-1 text-sm">
        {payments.map((p) => (
          <li key={p.id} className="flex justify-between gap-2">
            <span>{p.paid_on} · {METHOD_LABELS[p.method]}{p.months ? ` · +${p.months} mo` : ''}{p.note ? ` · ${p.note}` : ''}</span>
            <span className="font-semibold">{formatMMK(p.amount_mmk)}</span>
          </li>
        ))}
      </ul>
    </div>
  );

type PayPick = { invoiceId: string; amount: string };

const PaymentCard: React.FC<{
  schoolId: string; unpaid: Invoice[]; payments: Payment[]; pick: PayPick; setPick: (p: PayPick) => void; busy: boolean; run: RunFn;
}> = ({ schoolId, unpaid, payments, pick, setPick, busy, run }) => {
  const [method, setMethod] = useState<PayMethod>('kbzpay');
  const [paidOn, setPaidOn] = useState(today);
  const [months, setMonths] = useState(1);
  const [note, setNote] = useState('');

  const choose = (invoiceId: string) => {
    const inv = unpaid.find((i) => i.id === invoiceId);
    setPick({ invoiceId, amount: inv ? String(inv.total_mmk) : pick.amount });
  };
  const record = async () => {
    const ok = await run(() => ownerApi.recordPayment(schoolId, {
      invoiceId: pick.invoiceId || null, amount: Number(pick.amount) || 0, method, paidOn, months, note,
    }), 'Payment recorded. Paid-until moved forward.');
    if (ok) { setPick({ invoiceId: '', amount: '' }); setNote(''); setMonths(1); }
  };

  return (
    <Card title="Record a payment">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-700 sm:col-span-2">For invoice
          <select className={inputCls} value={pick.invoiceId} onChange={(e) => choose(e.target.value)}>
            <option value="">No invoice</option>
            {unpaid.map((i) => <option key={i.id} value={i.id}>#{i.number} · {i.period} · {formatMMK(i.total_mmk)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Amount (MMK)
          <input type="number" min={0} className={inputCls} value={pick.amount} onChange={(e) => setPick({ ...pick, amount: e.target.value })} />
        </label>
        <label className="text-sm font-medium text-slate-700">Method
          <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            {(Object.keys(METHOD_LABELS) as PayMethod[]).map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Paid on
          <input type="date" className={inputCls} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </label>
        <label className="text-sm font-medium text-slate-700">Add months to paid-until
          <input type="number" min={0} max={24} className={inputCls} value={months} onChange={(e) => setMonths(Math.min(24, Math.max(0, Number(e.target.value) || 0)))} />
        </label>
        <label className="text-sm font-medium text-slate-700 sm:col-span-2">Note
          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. transaction number" />
        </label>
      </div>
      <button type="button" disabled={busy || pick.amount === ''} className={`${btnPrimary} mt-3`} onClick={record}>
        <CircleDollarSign size={16} /> Record payment
      </button>
      <PastPayments payments={payments} />
    </Card>
  );
};

const useSchoolDetail = (school: SchoolRow, onChanged: () => void) => {
  const [detail, setDetail] = useState<SchoolDetail | null>(null);
  const [sub, setSub] = useState<Subscription>(school.subscription);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  const apply = useCallback((d: SchoolDetail) => { setDetail(d); setSub(d.subscription); }, []);

  useEffect(() => {
    ownerApi.detail(school.id).then(apply).catch((e) => setMsg({ ok: false, text: e.message }));
  }, [school.id, apply]);

  const run: RunFn = async (fn, okText) => {
    setBusy(true);
    setMsg(null);
    try {
      apply(await fn());
      setMsg({ ok: true, text: okText });
      onChanged();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong.' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { detail, sub, setSub, busy, msg, run };
};

const SchoolPage: React.FC<{ school: SchoolRow; prices: PriceList | null; onBack: () => void; onChanged: () => void }> = ({
  school, prices, onBack, onChanged,
}) => {
  const { detail, sub, setSub, busy, msg, run } = useSchoolDetail(school, onChanged);
  const [pick, setPick] = useState<PayPick>({ invoiceId: '', amount: '' });
  const invoices = detail?.invoices ?? [];
  const unpaid = invoices.filter((i) => i.status === 'unpaid');

  const payFor = (id: string) => {
    const inv = unpaid.find((i) => i.id === id);
    setPick({ invoiceId: id, amount: inv ? String(inv.total_mmk) : '' });
  };
  const voidInvoice = (inv: Invoice) => {
    if (window.confirm(`Void invoice #${inv.number}?`)) run(() => ownerApi.voidInvoice(inv.id), 'Invoice voided.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onBack} className={btnGhost}><ArrowLeft size={16} /> All schools</button>
        <h1 className="text-2xl font-bold text-slate-900">{school.name}</h1>
        {detail && <StateBadge state={detail.state} />}
      </div>
      <StatusLine msg={msg} />
      <div className="grid gap-5 lg:grid-cols-2">
        <SubscriptionCard sub={sub} setSub={setSub} prices={prices} students={(detail?.quote ?? school.quote).students} busy={busy}
          onSave={() => run(() => ownerApi.saveSubscription(school.id, sub), 'Saved.')} />
        <BillCard quote={detail?.quote ?? school.quote}>
          <InvoiceMaker schoolId={school.id} sub={sub} prices={prices} monthly={(detail?.quote ?? school.quote).total} busy={busy} run={run} />
        </BillCard>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <InvoicesCard invoices={invoices} school={school} onPay={payFor} onVoid={voidInvoice} />
        <PaymentCard schoolId={school.id} unpaid={unpaid} payments={detail?.payments ?? []} pick={pick} setPick={setPick} busy={busy} run={run} />
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Price list
// ---------------------------------------------------------------------------
const PriceListPage: React.FC<{ prices: PriceList; onSaved: (p: PriceList) => void }> = ({ prices, onSaved }) => {
  const [draft, setDraft] = useState<PriceList>(() => structuredClone(prices));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const edit = (fn: (p: PriceList) => void) => setDraft((d) => { const c = structuredClone(d); fn(c); return c; });
  const num = (v: string) => Math.max(0, Number(v) || 0);
  const tierMaxes = draft.packages.full_school.tiers.map((t) => t.max);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      onSaved(await ownerApi.savePriceList(draft));
      setMsg({ ok: true, text: 'Price list saved. New bills use these prices.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const cell = 'w-28 rounded border border-slate-300 px-2 py-1 text-right text-sm';

  return (
    <div className="space-y-5">
      {msg && <p role="status" className={`rounded-lg px-4 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}
      <Card title="Monthly package prices (MMK)">
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead><tr className="text-left text-slate-500"><th className="pr-3">Package</th>{tierMaxes.map((m) => <th key={m} className="px-1">Up to {m}</th>)}<th className="px-1">Above, per student</th></tr></thead>
            <tbody>
              {PACKAGE_KEYS.map((k) => (
                <tr key={k}>
                  <td className="py-1 pr-3 font-medium">{PACKAGE_LABELS[k]}</td>
                  {draft.packages[k].tiers.map((t, i) => (
                    <td key={i} className="px-1"><input aria-label={`${PACKAGE_LABELS[k]} up to ${t.max}`} type="number" className={cell} value={t.price}
                      onChange={(e) => edit((p) => { p.packages[k].tiers[i].price = num(e.target.value); })} /></td>
                  ))}
                  <td className="px-1"><input aria-label={`${PACKAGE_LABELS[k]} above rate`} type="number" className={cell} value={draft.packages[k].above_rate}
                    onChange={(e) => edit((p) => { p.packages[k].above_rate = num(e.target.value); })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Add-ons (per month)">
          <div className="space-y-2 text-sm">
            {(['parent_portal', 'student_service', 'extra_storage'] as const).map((k) => (
              <label key={k} className="flex items-center justify-between gap-3">{draft.addons[k].label}
                <input type="number" className={cell} value={draft.addons[k].price} onChange={(e) => edit((p) => { p.addons[k].price = num(e.target.value); })} />
              </label>
            ))}
            <label className="flex items-center justify-between gap-3">Feature on/off, per student
              <input type="number" aria-label="Feature on/off price per student" className={cell} value={draft.feature_toggle?.per_student ?? 100}
                onChange={(e) => edit((p) => { p.feature_toggle = { per_student: num(e.target.value) }; })} />
            </label>
            <p className="text-xs text-slate-500">Extra students above a tier are charged at the package&apos;s &quot;above&quot; rate, never more than the next tier.</p>
          </div>
        </Card>
        <Card title="SSD, training, storage and grace">
          <div className="space-y-2 text-sm">
            <label className="flex items-center justify-between gap-3">SSD lifetime price (one time)
              <input type="number" aria-label="SSD lifetime price" className={cell} value={draft.ssd.once} onChange={(e) => edit((p) => { p.ssd.once = num(e.target.value); })} />
            </label>
            <label className="flex items-center justify-between gap-3">SSD service charge per month
              <input type="number" aria-label="SSD service charge per month" className={cell} value={draft.ssd.monthly ?? 15000} onChange={(e) => edit((p) => { p.ssd.monthly = num(e.target.value); })} />
            </label>
            {PACKAGE_KEYS.map((k) => (
              <label key={k} className="flex items-center justify-between gap-3">On-site training: {PACKAGE_LABELS[k]}
                <input type="number" className={cell} value={draft.services[k].onsite_training} onChange={(e) => edit((p) => { p.services[k].onsite_training = num(e.target.value); })} />
              </label>
            ))}
            {PACKAGE_KEYS.map((k) => (
              <label key={`storage-${k}`} className="flex items-center justify-between gap-3">Storage included (GB): {PACKAGE_LABELS[k]}
                <input type="number" className={cell} value={draft.storage_included_gb?.[k] ?? 0}
                  onChange={(e) => edit((p) => { p.storage_included_gb = { ...(p.storage_included_gb ?? {}), [k]: num(e.target.value) }; })} />
              </label>
            ))}
            <label className="flex items-center justify-between gap-3">Grace days after paid-until
              <input type="number" className={cell} value={draft.grace_days} onChange={(e) => edit((p) => { p.grace_days = num(e.target.value); })} />
            </label>
          </div>
        </Card>
      </div>
      <button type="button" disabled={busy} className={btnPrimary} onClick={save}><Save size={16} /> Save price list</button>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Console shell
// ---------------------------------------------------------------------------
const SummaryTiles: React.FC<{ schools: SchoolRow[] }> = ({ schools }) => {
  const monthly = schools.filter((s) => s.state !== 'suspended').reduce((n, s) => n + (s.quote?.total || 0), 0);
  const students = schools.reduce((n, s) => n + (s.quote?.students || 0), 0);
  const attention = schools.filter((s) => s.state === 'grace' || s.state === 'overdue').length;
  const unpaid = schools.reduce((n, s) => n + (s.unpaid_invoices || 0), 0);
  const tiles: [string, string][] = [
    ['Schools', String(schools.length)],
    ['Students', students.toLocaleString('en-US')],
    ['Expected per month', formatMMK(monthly)],
    ['Need attention', `${attention} overdue/grace · ${unpaid} unpaid bills`],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map(([label, value]) => (
        <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
          <div className="mt-1 text-lg font-bold">{value}</div>
        </div>
      ))}
    </div>
  );
};

const SchoolListRow: React.FC<{ s: SchoolRow; onOpen: (id: string) => void }> = ({ s, onOpen }) => (
  <tr className="cursor-pointer border-t border-slate-100 hover:bg-emerald-50/50" onClick={() => onOpen(s.id)}>
    <td className="py-2.5">
      <button type="button" className="text-left font-semibold text-slate-900 hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(s.id); }}>{s.name}</button>
      <div className="text-xs text-slate-500">{s.email || s.slug || ''}</div>
    </td>
    <td>
      {PACKAGE_LABELS[s.subscription.package]}{s.subscription.edition === 'ssd' ? ' (SSD)' : ''}
      {!s.subscription.saved && <div className="text-xs text-slate-400">default</div>}
    </td>
    <td className="text-right">{s.quote.students}</td>
    <td className="text-right">{formatMMK(s.quote.total)}</td>
    <td className="pl-6">{s.subscription.paid_until ?? '—'}</td>
    <td><StateBadge state={s.state} />{s.unpaid_invoices > 0 && <span className="ml-1 text-xs text-amber-700">{s.unpaid_invoices} unpaid</span>}</td>
  </tr>
);

const SchoolsList: React.FC<{ schools: SchoolRow[]; loading: boolean; onOpen: (id: string) => void }> = ({ schools, loading, onOpen }) => {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? schools.filter((s) => `${s.name} ${s.slug ?? ''} ${s.email ?? ''}`.toLowerCase().includes(q)) : schools;
  }, [schools, query]);

  return (
    <>
      <SummaryTiles schools={schools} />
      <Card title="All schools" right={
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input aria-label="Search schools" placeholder="Search" className={`${inputCls} pl-8`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      }>
        {loading && schools.length === 0 ? <p className="text-sm text-slate-500">Loading…</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="py-2">School</th><th>Package</th><th className="text-right">Students</th><th className="text-right">Bill / month</th><th className="pl-6">Paid until</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => <SchoolListRow key={s.id} s={s} onOpen={onOpen} />)}
                {shown.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">No schools found.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-slate-500">New schools still sign up from the main page as today. They appear here as Full School until you choose their package.</p>
    </>
  );
};

const useOwnerData = () => {
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [prices, setPrices] = useState<PriceList | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [rows, list] = await Promise.all([ownerApi.overview(), ownerApi.getPriceList()]);
      setSchools(rows || []);
      setPrices(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, []);

  return { schools, prices, setPrices, error, loading, load };
};

const ConsoleHeader: React.FC<{
  email: string | null; isOwner: boolean; tab: 'schools' | 'prices'; setTab: (t: 'schools' | 'prices') => void; loading: boolean; onRefresh: () => void; onSignOut: () => void;
}> = ({ email, isOwner, tab, setTab, loading, onRefresh, onSignOut }) => (
  <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
      <img src={logoIem} alt="" className="h-9 w-9 object-contain" />
      <div className="mr-auto">
        <div className="flex items-center gap-1.5 font-bold"><CircleDollarSign size={16} className="text-emerald-600" /> IEM Finance console</div>
        <div className="text-xs text-slate-500">{email}</div>
      </div>
      <nav className="flex gap-1 rounded-lg bg-slate-100 p-1">
        <button type="button" onClick={() => setTab('schools')} className={`${btn} ${tab === 'schools' ? 'bg-white shadow-sm' : 'text-slate-600'}`}><Building2 size={16} /> Schools</button>
        <button type="button" onClick={() => setTab('prices')} className={`${btn} ${tab === 'prices' ? 'bg-white shadow-sm' : 'text-slate-600'}`}><Tags size={16} /> Price list</button>
      </nav>
      {isOwner && <a href="/owner" className={btnGhost}><ShieldCheck size={16} /> Owner console</a>}
      <button type="button" className={btnGhost} onClick={onRefresh} disabled={loading} aria-label="Refresh"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
      <button type="button" className={btnGhost} onClick={onSignOut}><LogOut size={16} /> Sign out</button>
    </div>
  </header>
);

const FINANCE_CONSOLE: ConsoleKind = {
  title: 'Finance console',
  subtitle: 'Packages, bills and payments. For the IEM owner and finance staff.',
  allowed: (role) => role === 'owner' || role === 'finance',
  denied: 'This login does not have access to the finance console.',
};

const FinanceConsole: React.FC = () => {
  const data = useOwnerData();
  const session = useConsoleSession(FINANCE_CONSOLE, data.load);
  const [tab, setTab] = useState<'schools' | 'prices'>('schools');
  const [openId, setOpenId] = useState<string | null>(null);

  if (session.phase === 'checking') return <ConsoleLoading />;
  if (session.phase === 'login') return <ConsoleLogin kind={FINANCE_CONSOLE} notice={session.notice} onDone={session.start} />;

  const open = tab === 'schools' ? data.schools.find((s) => s.id === openId) ?? null : null;
  const chooseTab = (t: 'schools' | 'prices') => { setTab(t); setOpenId(null); };

  return (
    <div className="min-h-screen bg-slate-100 font-['Segoe_UI',sans-serif] text-slate-900">
      <ConsoleHeader email={session.email} isOwner={session.role === 'owner'} tab={tab} setTab={chooseTab} loading={data.loading} onRefresh={data.load} onSignOut={session.signOut} />
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6">
        {data.error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{data.error}</p>}
        {tab === 'prices' && data.prices && <PriceListPage prices={data.prices} onSaved={(p) => { data.setPrices(p); data.load(); }} />}
        {open && <SchoolPage key={open.id} school={open} prices={data.prices} onBack={() => setOpenId(null)} onChanged={data.load} />}
        {tab === 'schools' && !open && <SchoolsList schools={data.schools} loading={data.loading} onOpen={setOpenId} />}
      </main>
    </div>
  );
};

export default FinanceConsole;
