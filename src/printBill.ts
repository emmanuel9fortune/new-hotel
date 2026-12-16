export type PrintableBill = {
  hotelName?: string;
  hotelAddress?: string;
  hotelPhone?: string;
  hotelEmail?: string;
  title: string;
  reference: string;
  issuedAt?: string | null;
  guestName?: string | null;
  guestEmail?: string | null;
  guestPhone?: string | null;
  status: string;
  paymentMethod?: string | null;
  currencyCode: string;
  lines: Array<{ description: string; quantity?: string | number | null; unitAmount?: string | number | null; amount: string | number }>;
  totals: Array<{ label: string; amount: string | number; negative?: boolean; emphasize?: boolean }>;
  note?: string;
};

const escapeHtml = (value: unknown) => String(value ?? "—").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const printableAmount = (value: string | number, currency: string) => `${currency.trim()} ${Number(value).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function printBill(bill: PrintableBill) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) { window.alert("Allow pop-ups for this site to print the bill."); return; }
  const lines = bill.lines.map((line) => `<tr><td>${escapeHtml(line.description)}</td><td>${escapeHtml(line.quantity ?? "—")}</td><td>${line.unitAmount == null ? "—" : escapeHtml(printableAmount(line.unitAmount, bill.currencyCode))}</td><td>${escapeHtml(printableAmount(line.amount, bill.currencyCode))}</td></tr>`).join("");
  const totals = bill.totals.map((total) => `<div class="total${total.emphasize ? " final" : ""}"><span>${escapeHtml(total.label)}</span><b>${total.negative ? "−" : ""}${escapeHtml(printableAmount(total.amount, bill.currencyCode))}</b></div>`).join("");
  const date = bill.issuedAt ? new Date(bill.issuedAt).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : new Date().toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(bill.title)} · ${escapeHtml(bill.reference)}</title><style>
    *{box-sizing:border-box}body{margin:0;padding:32px;background:#f4f2ed;color:#282820;font:13px/1.5 Arial,sans-serif}.sheet{max-width:820px;margin:auto;padding:42px;background:#fff;border:1px solid #e3dfd4}.brand{display:flex;justify-content:space-between;gap:22px;padding-bottom:22px;border-bottom:2px solid #a78a52}.hotel h2{margin:0 0 6px;font:26px Georgia,serif}.hotel p{margin:2px 0;color:#68685f;font-size:11px}.document{text-align:right}.document small{color:#8b7444;font-weight:700;letter-spacing:.14em;text-transform:uppercase}.document h1{margin:5px 0;font:25px Georgia,serif}.document b{font-size:12px}.meta{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:22px 0}.meta div{display:grid;gap:3px}.meta small{color:#8b7444;font-size:9px;font-weight:700;letter-spacing:.12em}.meta span{color:#444}.meta b{text-transform:capitalize}.bill-table{width:100%;border-collapse:collapse;margin-top:3px}.bill-table th{padding:10px 8px;background:#f3f0e8;color:#665a3f;text-align:left;font-size:9px;letter-spacing:.1em}.bill-table td{padding:11px 8px;border-bottom:1px solid #e8e5dc;vertical-align:top}.bill-table td:not(:first-child),.bill-table th:not(:first-child){text-align:right}.totals{width:min(100%,360px);margin:18px 0 0 auto}.total{display:flex;justify-content:space-between;gap:20px;padding:7px 0;color:#56574f}.total.final{margin-top:4px;padding-top:12px;border-top:1px solid #9c814a;color:#292a23;font-size:15px}.note{margin-top:26px;padding:12px;background:#f7f5ef;color:#626258;font-size:11px}.foot{display:flex;justify-content:space-between;gap:15px;margin-top:28px;padding-top:14px;border-top:1px solid #ddd9cf;color:#77766e;font-size:10px}@media print{body{padding:0;background:white}.sheet{max-width:none;border:0;padding:0}.bill-table tr{break-inside:avoid}}@media(max-width:600px){body{padding:10px}.sheet{padding:20px}.brand{gap:12px}.hotel h2,.document h1{font-size:20px}.meta{gap:10px}}
    </style></head><body><main class="sheet"><header class="brand"><div class="hotel"><h2>${escapeHtml(bill.hotelName ?? "Regal Empire Luxury Hotel")}</h2><p>${escapeHtml(bill.hotelAddress ?? "Auchi, Edo State, Nigeria")}</p><p>${escapeHtml(bill.hotelPhone ?? "")}${bill.hotelEmail ? ` · ${escapeHtml(bill.hotelEmail)}` : ""}</p></div><div class="document"><small>${escapeHtml(bill.status)}</small><h1>${escapeHtml(bill.title)}</h1><b>${escapeHtml(bill.reference)}</b></div></header><section class="meta"><div><small>BILLED TO</small><b>${escapeHtml(bill.guestName)}</b><span>${escapeHtml(bill.guestEmail)}</span><span>${escapeHtml(bill.guestPhone)}</span></div><div><small>DOCUMENT DETAILS</small><b>${escapeHtml(date)}</b><span>Payment: ${escapeHtml((bill.paymentMethod ?? "Not recorded").replaceAll("_", " "))}</span><span>Currency: ${escapeHtml(bill.currencyCode.trim())}</span></div></section><table class="bill-table"><thead><tr><th>DESCRIPTION</th><th>QTY</th><th>UNIT PRICE</th><th>AMOUNT</th></tr></thead><tbody>${lines || `<tr><td colspan="4">No line items are recorded.</td></tr>`}</tbody></table><section class="totals">${totals}</section>${bill.note ? `<p class="note">${escapeHtml(bill.note)}</p>` : ""}<footer class="foot"><span>Thank you for choosing ${escapeHtml(bill.hotelName ?? "Regal Empire Luxury Hotel")}.</span><span>Printed ${escapeHtml(new Date().toLocaleString("en-NG"))}</span></footer></main><script>window.onload=()=>window.print()</script></body></html>`);
  printWindow.document.close();
}
