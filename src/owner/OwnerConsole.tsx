import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Building2, CircleDollarSign, FileText, LogOut, Plus, Printer, RefreshCw, Save, Search, ShieldCheck, Tags, X,
} from 'lucide-react';
import logoIem from '../sms/src/LOGO_IEM.png';
import {
  ownerApi, formatMMK, PACKAGE_KEYS, PACKAGE_LABELS, METHOD_LABELS,
  type BillLine, type Invoice, type PackageKey, type PayMethod, type PriceList, type SchoolDetail, type SchoolRow,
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

const inputCls = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-50';
const btnPrimary = `${btn} bg-emerald-600 text-white hover:bg-emerald-700`;
const btnGhost = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

function printInvoice(inv: Invoice, school: SchoolRow) {
  const w = window.open('', '_blank', 'width=800,height=900');
  if (!w) return;
  const rows = inv.lines
    .map((l) => `<tr><td>${escapeHtml(l.label)}${l.one_time ? ' <em>(one-time)</em>' : ''}</td><td class="r">${escapeHtml(formatMMK(l.amount))}</td></tr>`)
    .join('');
  w.document.write(`<!DOCTYPE html><html><head><title>Invoice ${inv.number}</title><style>
    body{font-family:Segoe UI,Arial,sans-serif;color:#0f172a;margin:40px}
    h1{margin:0 0 4px;font-size:26px} .muted{color:#64748b} table{width:100%;border-collapse:collapse;margin-top:24px}
    td,th{padding:10px;border-bottom:1px solid #e2e8f0;text-align:left} .r{text-align:right} tfoot td{font-weight:700;font-size:18px;border-bottom:none}
    .stamp{display:inline-block;margin-top:16px;padding:4px 12px;border-radius:999px;font-weight:700;background:${inv.status === 'paid' ? '#d1fae5' : inv.status === 'void' ? '#e2e8f0' : '#fef3c7'}}
  </style></head><body>
    <h1>IEM Invoice #${inv.number}</h1>
    <div class="muted">Month: ${escapeHtml(inv.period)} · Issued ${escapeHtml(inv.created_at.slice(0, 10))}</div>
    <p><strong>Bill to:</strong> ${escapeHtml(school.name)}${school.email ? `<br>${escapeHtml(school.email)}` : ''}${school.phone ? `<br>${escapeHtml(school.phone)}` : ''}</p>
    <table><thead><tr><th>Item</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td>Total</td><td class="r">${escapeHtml(formatMMK(inv.total_mmk))}</td></tr></tfoot></table>
    <div class="stamp">${inv.status.toUpperCase()}</div>
    <p class="muted" style="margin-top:32px">Pay by KBZPay, WavePay, bank transfer or cash. Thank you.</p>
    <script>window.onload=function(){window.print()}</script>
  </body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------
const OwnerLogin: React.FC<{ onDone: () => void; notice?: string }> = ({ onDone, notice }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(notice || '');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await ownerApi.signIn(email, password);
      if (!(await ownerApi.isOwner())) {
        await ownerApi.signOut();
        setError('This login is not the platform owner.');
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4 font-['Segoe_UI',sans-serif]">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <img src={logoIem} alt="IEM" className="mx-auto mb-3 h-14 w-14 object-contain" />
        <h1 className="text-center text-xl font-bold text-slate-900">Owner console</h1>
        <p className="mb-6 text-center text-sm text-slate-500">Only for the IEM owner.</p>
        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="owner-email">Email</label>
        <input id="owner-email" type="email" required autoComplete="username" className={`${inputCls} mb-3`} value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="owner-password">Password</label>
        <input id="owner-password" type="password" required autoComplete="current-password" className={`${inputCls} mb-4`} value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className={`${btnPrimary} w-full`}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
};

// ---------------------------------------------------------------------------
// School detail
// ---------------------------------------------------------------------------
const SchoolPage: React.FC<{ school: SchoolRow; prices: PriceList | null; onBack: () => void; onChanged: () => void }> = ({
  school, prices, onBack, onChanged,
}) => {
  const [detail, setDetail] = useState<SchoolDetail | null>(null);
  const [sub, setSub] = useState<Subscription>(school.subscription);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [period, setPeriod] = useState(thisMonth());
  const [extra, setExtra] = useState<BillLine[]>([]);

  const [payInvoice, setPayInvoice] = useState<string>('');
  const [payAmount, setPayAmount] = useState<string>('');
  const [payMethod, setPayMethod] = useState<PayMethod>('kbzpay');
  const [payDate, setPayDate] = useState(today());
  const [payMonths, setPayMonths] = useState(1);
  const [payNote, setPayNote] = useState('');

  const apply = useCallback((d: SchoolDetail) => {
    setDetail(d);
    setSub(d.subscription);
  }, []);

  useEffect(() => {
    ownerApi.detail(school.id).then(apply).catch((e) => setMsg({ ok: false, text: e.message }));
  }, [school.id, apply]);

  const run = async (fn: () => Promise<SchoolDetail>, okText: string) => {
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

  const unpaid = (detail?.invoices ?? []).filter((i) => i.status === 'unpaid');
  const svc = prices?.services?.[sub.package];
  const included = (key: 'parent_portal' | 'student_service') =>
    Boolean(prices?.addons?.[key]?.included_in?.includes(sub.package));

  const setAddon = (key: keyof Subscription['addons'], value: boolean | number) =>
    setSub((s) => ({ ...s, addons: { ...s.addons, [key]: value } }));

  const pickInvoice = (id: string) => {
    setPayInvoice(id);
    const inv = unpaid.find((i) => i.id === id);
    if (inv) setPayAmount(String(inv.total_mmk));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onBack} className={btnGhost}><ArrowLeft size={16} /> All schools</button>
        <h1 className="text-2xl font-bold text-slate-900">{school.name}</h1>
        {detail && <StateBadge state={detail.state} />}
      </div>
      {msg && (
        <p role="status" className={`rounded-lg px-4 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Package and add-ons">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700">Edition
              <select className={inputCls} value={sub.edition}
                onChange={(e) => setSub((s) => ({ ...s, edition: e.target.value as Subscription['edition'], package: e.target.value === 'ssd' ? 'tutor' : s.package }))}>
                <option value="cloud">Cloud (online)</option>
                <option value="ssd">SSD (offline, Tutor only)</option>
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

          {sub.edition === 'cloud' && (
            <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
              {(['parent_portal', 'student_service'] as const).map((key) => (
                <label key={key} className="flex items-center gap-2">
                  <input type="checkbox" disabled={included(key)} checked={included(key) || Boolean(sub.addons[key])}
                    onChange={(e) => setAddon(key, e.target.checked)} />
                  {prices?.addons?.[key]?.label ?? key} {included(key) ? <em className="text-slate-500">(included)</em> : <span className="text-slate-500">{formatMMK(prices?.addons?.[key]?.price)}</span>}
                </label>
              ))}
              <label className="flex items-center gap-2">
                <input type="number" min={0} className="w-20 rounded border border-slate-300 px-2 py-1" value={sub.addons.extra_storage ?? 0}
                  onChange={(e) => setAddon('extra_storage', Math.max(0, Number(e.target.value) || 0))} />
                × Extra Storage (50 GB, {formatMMK(prices?.addons?.extra_storage?.price)} each)
              </label>
              <label className="flex items-center gap-2">
                <input type="number" min={0} className="w-20 rounded border border-slate-300 px-2 py-1" value={sub.addons.extra_students ?? 0}
                  onChange={(e) => setAddon('extra_students', Math.max(0, Number(e.target.value) || 0))} />
                × Extra Students (blocks of {prices?.addons?.extra_students?.block ?? 50}, {Math.round((prices?.addons?.extra_students?.discount ?? 0.5) * 100)}% off)
              </label>
            </div>
          )}

          <label className="mt-3 block text-sm font-medium text-slate-700">Notes
            <textarea rows={2} className={inputCls} value={sub.notes ?? ''} onChange={(e) => setSub((s) => ({ ...s, notes: e.target.value }))} />
          </label>
          <button type="button" disabled={busy} className={`${btnPrimary} mt-3`}
            onClick={() => run(() => ownerApi.saveSubscription(school.id, sub), 'Saved.')}>
            <Save size={16} /> Save
          </button>
        </Card>

        <Card title="Monthly bill now" right={<span className="text-sm text-slate-500">{detail?.quote.students ?? school.quote.students} students · {detail?.quote.tier ?? school.quote.tier}</span>}>
          <table className="w-full text-sm">
            <tbody>
              {(detail?.quote.lines ?? school.quote.lines).map((l, i) => (
                <tr key={i} className="border-b border-slate-100"><td className="py-2">{l.label}</td><td className="py-2 text-right">{formatMMK(l.amount)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td className="pt-3 font-bold">Total per month</td><td className="pt-3 text-right text-lg font-bold">{formatMMK(detail?.quote.total ?? school.quote.total)}</td></tr></tfoot>
          </table>
          <p className="mt-2 text-xs text-slate-500">Uses the saved package. Press Save first after changing it. Students are counted live.</p>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <h3 className="mb-2 text-sm font-bold text-slate-800">Make an invoice</h3>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-sm text-slate-700">Month
                <input type="month" className={inputCls} value={period} onChange={(e) => setPeriod(e.target.value)} />
              </label>
              {svc && svc.onsite_training > 0 && (
                <button type="button" className={btnGhost} onClick={() => setExtra((x) => [...x, { label: 'On-site training', amount: svc.onsite_training }])}>+ On-site training</button>
              )}
              <button type="button" className={btnGhost} onClick={() => setExtra((x) => [...x, { label: 'Travel', amount: 0 }])}>+ Travel</button>
              {sub.edition === 'ssd' && (
                <button type="button" className={btnGhost} onClick={() => setExtra((x) => [...x, { label: 'SSD (one-time)', amount: prices?.ssd?.once ?? 400000 }])}>+ SSD one-time</button>
              )}
              <button type="button" className={btnGhost} onClick={() => setExtra((x) => [...x, { label: '', amount: 0 }])}><Plus size={14} /> Other item</button>
            </div>
            {extra.map((l, i) => (
              <div key={i} className="mt-2 flex items-center gap-2">
                <input aria-label="Item" placeholder="Item" className={inputCls} value={l.label} onChange={(e) => setExtra((x) => x.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
                <input aria-label="Amount" type="number" className={`${inputCls} w-36`} value={l.amount} onChange={(e) => setExtra((x) => x.map((y, j) => (j === i ? { ...y, amount: Number(e.target.value) || 0 } : y)))} />
                <button type="button" aria-label="Remove item" className="text-slate-400 hover:text-red-600" onClick={() => setExtra((x) => x.filter((_, j) => j !== i))}><X size={16} /></button>
              </div>
            ))}
            <button type="button" disabled={busy} className={`${btnPrimary} mt-3`}
              onClick={async () => { if (await run(() => ownerApi.createInvoice(school.id, period, extra), `Invoice for ${period} created.`)) setExtra([]); }}>
              <FileText size={16} /> Create invoice
            </button>
          </div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Invoices">
          {(detail?.invoices ?? []).length === 0 ? <p className="text-sm text-slate-500">No invoices yet.</p> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-slate-500"><th className="py-1">#</th><th>Month</th><th className="text-right">Total</th><th className="pl-4">Status</th><th /></tr></thead>
              <tbody>
                {detail!.invoices.map((inv) => (
                  <tr key={inv.id} className="border-t border-slate-100">
                    <td className="py-2">{inv.number}</td>
                    <td>{inv.period}</td>
                    <td className="text-right">{formatMMK(inv.total_mmk)}</td>
                    <td className="pl-4"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${inv.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : inv.status === 'void' ? 'bg-slate-200 text-slate-600' : 'bg-amber-100 text-amber-800'}`}>{inv.status}</span></td>
                    <td className="space-x-2 whitespace-nowrap text-right">
                      <button type="button" aria-label={`Print invoice ${inv.number}`} className="text-slate-500 hover:text-slate-900" onClick={() => printInvoice(inv, school)}><Printer size={16} /></button>
                      {inv.status === 'unpaid' && (
                        <>
                          <button type="button" className="text-xs font-semibold text-emerald-700 hover:underline" onClick={() => pickInvoice(inv.id)}>Record payment</button>
                          <button type="button" className="text-xs font-semibold text-slate-500 hover:text-red-600"
                            onClick={() => { if (window.confirm(`Void invoice #${inv.number}?`)) run(() => ownerApi.voidInvoice(inv.id), 'Invoice voided.'); }}>Void</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Record a payment">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">For invoice
              <select className={inputCls} value={payInvoice} onChange={(e) => pickInvoice(e.target.value)}>
                <option value="">No invoice</option>
                {unpaid.map((i) => <option key={i.id} value={i.id}>#{i.number} · {i.period} · {formatMMK(i.total_mmk)}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium text-slate-700">Amount (MMK)
              <input type="number" min={0} className={inputCls} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
            </label>
            <label className="text-sm font-medium text-slate-700">Method
              <select className={inputCls} value={payMethod} onChange={(e) => setPayMethod(e.target.value as PayMethod)}>
                {(Object.keys(METHOD_LABELS) as PayMethod[]).map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium text-slate-700">Paid on
              <input type="date" className={inputCls} value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </label>
            <label className="text-sm font-medium text-slate-700">Add months to paid-until
              <input type="number" min={0} max={24} className={inputCls} value={payMonths} onChange={(e) => setPayMonths(Math.min(24, Math.max(0, Number(e.target.value) || 0)))} />
            </label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">Note
              <input className={inputCls} value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="e.g. transaction number" />
            </label>
          </div>
          <button type="button" disabled={busy || payAmount === ''} className={`${btnPrimary} mt-3`}
            onClick={async () => {
              const ok = await run(() => ownerApi.recordPayment(school.id, {
                invoiceId: payInvoice || null, amount: Number(payAmount) || 0, method: payMethod, paidOn: payDate, months: payMonths, note: payNote,
              }), 'Payment recorded. Paid-until moved forward.');
              if (ok) { setPayInvoice(''); setPayAmount(''); setPayNote(''); setPayMonths(1); }
            }}>
            <CircleDollarSign size={16} /> Record payment
          </button>

          {(detail?.payments ?? []).length > 0 && (
            <div className="mt-5 border-t border-slate-200 pt-3">
              <h3 className="mb-2 text-sm font-bold text-slate-800">Past payments</h3>
              <ul className="space-y-1 text-sm">
                {detail!.payments.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2">
                    <span>{p.paid_on} · {METHOD_LABELS[p.method]}{p.months ? ` · +${p.months} mo` : ''}{p.note ? ` · ${p.note}` : ''}</span>
                    <span className="font-semibold">{formatMMK(p.amount_mmk)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Price list
// ---------------------------------------------------------------------------
const PriceListPage: React.FC<{ prices: PriceList; onSaved: (p: PriceList) => void }> = ({ prices, onSaved }) => {
  const [draft, setDraft] = useState<PriceList>(() => JSON.parse(JSON.stringify(prices)));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const edit = (fn: (p: PriceList) => void) => setDraft((d) => { const c = JSON.parse(JSON.stringify(d)) as PriceList; fn(c); return c; });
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
            <label className="flex items-center justify-between gap-3">Extra Students: block size
              <input type="number" className={cell} value={draft.addons.extra_students.block} onChange={(e) => edit((p) => { p.addons.extra_students.block = Math.max(1, num(e.target.value)); })} />
            </label>
            <label className="flex items-center justify-between gap-3">Extra Students: discount %
              <input type="number" min={0} max={100} className={cell} value={Math.round(draft.addons.extra_students.discount * 100)}
                onChange={(e) => edit((p) => { p.addons.extra_students.discount = Math.min(100, num(e.target.value)) / 100; })} />
            </label>
          </div>
        </Card>
        <Card title="SSD, training and grace">
          <div className="space-y-2 text-sm">
            <label className="flex items-center justify-between gap-3">SSD one-time price
              <input type="number" className={cell} value={draft.ssd.once} onChange={(e) => edit((p) => { p.ssd.once = num(e.target.value); })} />
            </label>
            <label className="flex items-center justify-between gap-3">SSD per student per month
              <input type="number" className={cell} value={draft.ssd.per_student} onChange={(e) => edit((p) => { p.ssd.per_student = num(e.target.value); })} />
            </label>
            {PACKAGE_KEYS.map((k) => (
              <label key={k} className="flex items-center justify-between gap-3">On-site training: {PACKAGE_LABELS[k]}
                <input type="number" className={cell} value={draft.services[k].onsite_training} onChange={(e) => edit((p) => { p.services[k].onsite_training = num(e.target.value); })} />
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
const OwnerConsole: React.FC = () => {
  const [phase, setPhase] = useState<'checking' | 'login' | 'ready'>('checking');
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState<string | null>(null);
  const [tab, setTab] = useState<'schools' | 'prices'>('schools');
  const [schools, setSchools] = useState<SchoolRow[]>([]);
  const [prices, setPrices] = useState<PriceList | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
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

  const start = useCallback(async () => {
    const who = await ownerApi.currentEmail();
    if (who && (await ownerApi.isOwner())) {
      setEmail(who);
      setPhase('ready');
      load();
    } else {
      if (who) setNotice('You are signed in with a login that is not the platform owner. Sign in with the owner login.');
      setPhase('login');
    }
  }, [load]);

  useEffect(() => { document.title = 'IEM Owner console'; start(); }, [start]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? schools.filter((s) => `${s.name} ${s.slug ?? ''} ${s.email ?? ''}`.toLowerCase().includes(q)) : schools;
  }, [schools, query]);

  const totals = useMemo(() => ({
    monthly: schools.filter((s) => s.state !== 'suspended').reduce((n, s) => n + (s.quote?.total || 0), 0),
    students: schools.reduce((n, s) => n + (s.quote?.students || 0), 0),
    attention: schools.filter((s) => s.state === 'grace' || s.state === 'overdue').length,
    unpaid: schools.reduce((n, s) => n + (s.unpaid_invoices || 0), 0),
  }), [schools]);

  if (phase === 'checking') return <div className="flex min-h-screen items-center justify-center bg-slate-900 text-slate-300">Loading…</div>;
  if (phase === 'login') return <OwnerLogin notice={notice} onDone={() => { setNotice(''); start(); }} />;

  const open = schools.find((s) => s.id === openId) ?? null;

  return (
    <div className="min-h-screen bg-slate-100 font-['Segoe_UI',sans-serif] text-slate-900">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <img src={logoIem} alt="" className="h-9 w-9 object-contain" />
          <div className="mr-auto">
            <div className="flex items-center gap-1.5 font-bold"><ShieldCheck size={16} className="text-emerald-600" /> IEM Owner console</div>
            <div className="text-xs text-slate-500">{email}</div>
          </div>
          <nav className="flex gap-1 rounded-lg bg-slate-100 p-1">
            <button type="button" onClick={() => { setTab('schools'); setOpenId(null); }} className={`${btn} ${tab === 'schools' ? 'bg-white shadow-sm' : 'text-slate-600'}`}><Building2 size={16} /> Schools</button>
            <button type="button" onClick={() => setTab('prices')} className={`${btn} ${tab === 'prices' ? 'bg-white shadow-sm' : 'text-slate-600'}`}><Tags size={16} /> Price list</button>
          </nav>
          <button type="button" className={btnGhost} onClick={load} disabled={loading} aria-label="Refresh"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
          <button type="button" className={btnGhost} onClick={async () => { await ownerApi.signOut(); setEmail(null); setPhase('login'); }}><LogOut size={16} /> Sign out</button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6">
        {error && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        {tab === 'prices' && prices && <PriceListPage prices={prices} onSaved={(p) => { setPrices(p); load(); }} />}

        {tab === 'schools' && open && (
          <SchoolPage key={open.id} school={open} prices={prices} onBack={() => setOpenId(null)} onChanged={load} />
        )}

        {tab === 'schools' && !open && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['Schools', String(schools.length)],
                ['Students', totals.students.toLocaleString('en-US')],
                ['Expected per month', formatMMK(totals.monthly)],
                ['Need attention', `${totals.attention} overdue/grace · ${totals.unpaid} unpaid bills`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
                  <div className="mt-1 text-lg font-bold">{value}</div>
                </div>
              ))}
            </div>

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
                      {shown.map((s) => (
                        <tr key={s.id} className="cursor-pointer border-t border-slate-100 hover:bg-emerald-50/50" onClick={() => setOpenId(s.id)}>
                          <td className="py-2.5">
                            <button type="button" className="text-left font-semibold text-slate-900 hover:underline" onClick={(e) => { e.stopPropagation(); setOpenId(s.id); }}>{s.name}</button>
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
                      ))}
                      {shown.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">No schools found.</td></tr>}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <p className="text-xs text-slate-500">New schools still sign up from the main page as today. They appear here as Full School until you choose their package.</p>
          </>
        )}
      </main>
    </div>
  );
};

export default OwnerConsole;
