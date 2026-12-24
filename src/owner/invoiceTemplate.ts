// =============================================================================
// The printed invoice, laid out like the company's invoice design (Design.pdf).
// Change the company details here.
// =============================================================================
import logoUrl from '../sms/src/LOGO_IEM.png?inline'; // embedded, so the print window never waits for it
import { METHOD_LABELS, type BillLine, type Invoice, type Payment, type SchoolRow } from './ownerApi';

export const COMPANY = {
  name: 'PLUMERIAN COMPANY LIMITED',
  office: 'MYANMAR OFFICE- NO.8, JUNCTION OF MYOMA ROAD & MYAING ROAD, PAKOKKU, MAGWE REGION.',
  phone: '+959 782 226 949',
  email: 'plumeriantech@gmail.com',
  website: 'www.plumerian.com',
  signer: 'MIN HEIN HTET',
  signerTitle: 'CFO & BOARD MEMBER',
  stamp: 'PLUMERIAN CO., LTD',
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const n0 = (n: number | null | undefined) => Math.round(Number(n || 0)).toLocaleString('en-US');

/** The faint round company stamp, drawn as SVG. */
const stamp = (logo: string) => `
<svg class="stamp" viewBox="0 0 120 120" aria-hidden="true">
  <defs><path id="ring" d="M60,60 m-44,0 a44,44 0 1,1 88,0 a44,44 0 1,1 -88,0"/></defs>
  <circle cx="60" cy="60" r="56" fill="none" stroke="#b9aea4" stroke-width="3" stroke-dasharray="4 3"/>
  <circle cx="60" cy="60" r="34" fill="none" stroke="#b9aea4" stroke-width="1.5"/>
  <text font-size="12" font-weight="700" letter-spacing="3" fill="#b9aea4"><textPath href="#ring">${esc(COMPANY.stamp)}</textPath></text>
  <image href="${logo}" x="38" y="38" width="44" height="44" opacity="0.45"/>
</svg>`;

/** Full HTML page for one invoice. `payment` fills the method and transaction id once paid. */
export function invoiceHtml(inv: Invoice, school: SchoolRow, payment?: Payment | null): string {
  const logo = logoUrl.startsWith('data:') ? logoUrl : new URL(logoUrl, window.location.href).href;
  const items = inv.lines.filter((l) => !l.kind);
  const tax = inv.lines.filter((l) => l.kind === 'tax');
  const discount = inv.lines.filter((l) => l.kind === 'discount');
  const subtotal = items.reduce((n, l) => n + l.amount, 0);
  const minRows = 6;
  const rows = items.map((l) => `<tr><td>${esc(l.label)}${l.one_time && !/one.time/i.test(l.label) ? ' <em>(one time)</em>' : ''}</td>`
      + `<td class="c">${esc(String(l.qty ?? 1))}</td><td class="r">${n0(l.price ?? l.amount)}</td><td class="r">${n0(l.amount)}</td></tr>`).join('')
    + '<tr class="blank"><td></td><td></td><td></td><td></td></tr>'.repeat(Math.max(0, minRows - items.length));
  const adj = (lines: BillLine[]) => (lines.length
    ? lines.map((l) => `${l.pct ? `${l.pct}% ` : ''}${n0(l.amount)}`).join(', ')
    : '-');
  const method = payment ? METHOD_LABELS[payment.method] : 'Cash / E-Pay';
  const date = (payment?.paid_on ?? inv.created_at).slice(0, 10);

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Invoice ${inv.number}</title><style>
  @page{size:A4;margin:10mm}
  html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  *{box-sizing:border-box} body{font-family:Poppins,Montserrat,"Segoe UI",Arial,sans-serif;color:#111;margin:0}
  .sheet{border:2px solid #111;max-width:820px;margin:0 auto;min-height:1060px;display:flex;flex-direction:column}
  @media print{.sheet{max-width:none;width:100%;min-height:274mm}.body{padding-top:28px}.sign{padding:20px 0 22px}.signer .line{margin-bottom:70px}}
  .top{display:flex;border-bottom:2px solid #111}
  .logo{width:150px;border-right:2px solid #111;display:flex;align-items:center;justify-content:center;padding:14px}
  .logo img{width:140px;height:140px;margin:-12px}
  .co{flex:1;padding:22px 20px 14px;text-align:center}
  .co h1{margin:0;color:#4fa79c;font-size:31px;font-weight:600;letter-spacing:.3px;white-space:nowrap}
  .co p{margin:16px 0 0;color:#1b4fb4;font-size:14px;font-weight:600;text-transform:uppercase}
  .bill{border-bottom:2px solid #111;padding:18px 46px}
  .bill table{width:100%;border-collapse:collapse;font-size:15px}
  .bill td{padding:3px 0;font-weight:600;vertical-align:top} .bill td.right{text-align:right;white-space:nowrap}
  .bill span{font-weight:400}
  .body{padding:44px 46px 0;flex:1;display:flex;flex-direction:column}
  table.items{width:100%;border-collapse:collapse;font-size:14px}
  .items th{background:#4fa79c;color:#fff;font-weight:400;padding:12px;border:1px solid #111;text-transform:uppercase}
  .items td{border:1px solid #111;padding:10px 12px;height:50px;vertical-align:middle}
  .items tr{break-inside:avoid}
  .items th:nth-child(1){width:50%} .r{text-align:right} .c{text-align:center}
  .under{display:flex;justify-content:space-between;gap:24px;margin-top:22px}
  .pay{font-size:15px;line-height:2} .pay b{display:inline-block;width:170px}
  .sums{width:270px;font-size:15px} .sums div{display:flex;justify-content:space-between;border-top:1px solid #111;padding:5px 0}
  .sums .total{font-size:24px;border-bottom:none}
  .sign{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;padding:40px 0 34px}
  .contact{font-style:italic;font-size:14px;line-height:1.35}
  .signer{text-align:center;font-size:14px} .signer .line{font-size:12px;margin-bottom:110px}
  .signer b{display:block;font-size:16px}
  .stamp{width:120px;height:120px}
  .status{display:inline-block;margin-top:14px;padding:3px 12px;border-radius:999px;font-size:12px;font-weight:700;
    background:${inv.status === 'paid' ? '#d1fae5' : inv.status === 'void' ? '#e2e8f0' : '#fef3c7'}}
  @media print{.status{display:none}}
</style></head><body><div class="sheet">
  <div class="top">
    <div class="logo"><img src="${logo}" alt=""></div>
    <div class="co"><h1>${esc(COMPANY.name)}</h1><p>${esc(COMPANY.office)}</p></div>
  </div>
  <div class="bill"><table>
    <tr><td>RECEIPT NO.: <span>${inv.number}</span></td><td class="right"></td></tr>
    <tr><td>BILLED TO: <span>${esc(school.name)}</span></td><td class="right">MONTH: <span>${esc(inv.period)}</span></td></tr>
    <tr><td>ADDRESS: <span>${esc([school.phone, school.email].filter(Boolean).join(' · '))}</span></td><td class="right">DATE: <span>${esc(date)}</span></td></tr>
  </table></div>
  <div class="body">
    <table class="items"><thead><tr><th>Description</th><th>Qty.</th><th>Unit price</th><th>Total</th></tr></thead>
      <tbody>${rows}</tbody></table>
    <div class="under">
      <div class="pay">
        <div><b>PAYMENT METHOD :</b> ${esc(method)}</div>
        <div><b>TRANSACTION ID &nbsp; :</b> ${esc(payment?.note ?? '')}</div>
        <div class="status">${inv.status.toUpperCase()}</div>
      </div>
      <div class="sums">
        <div><span>SUB-TOTAL:</span><span>${n0(subtotal)}</span></div>
        <div><span>DISCOUNT:</span><span>${esc(adj(discount))}</span></div>
        <div><span>TAX</span><span>${esc(adj(tax))}</span></div>
        <div class="total"><span>TOTAL:</span><span>${n0(inv.total_mmk)} MMK</span></div>
      </div>
    </div>
    <div class="sign">
      <div class="contact">Contact Us<br>${esc(COMPANY.phone)}<br>${esc(COMPANY.email)}<br>website- ${esc(COMPANY.website)}</div>
      ${stamp(logo)}
      <div class="signer"><div class="line">SIGNATURE</div><b>${esc(COMPANY.signer)}</b>${esc(COMPANY.signerTitle)}</div>
    </div>
  </div>
</div><script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
}
