import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-finance.css";

type Summary = { currencyCode: string; grossRevenue: string; refunds: string; netRevenue: string; expenses: string; paidExpenses: string; pendingExpenses: string; netAfterExpenses: string; successfulPayments: number; completedRefunds: number; averagePayment: string };
type Trend = { bucket: string; currencyCode: string; gross: number; refunds: number; expenses: number; payments: number; refundCount: number; expenseCount: number };
type Analytics = { period: string; startDate?: string; endDate?: string; summary: Summary[]; trend: Trend[]; pendingRefunds: number; failedPayments: number; error?: string };
type LedgerTransaction = { id: string; type: string; status: string; transactionReference: string | null; createdAt: string; processedAt: string | null; amount: string; currencyCode: string; paymentReference: string; providerCode: string | null; paymentStatus: string; bookingReference: string | null; guestName: string | null; refundReference: string | null; direction?: "inflow" | "outflow" };
type AuditActivity = { id: string; action: string; entityType: string; entityId: string | null; beforeData: unknown; afterData: unknown; requestId: string | null; ipAddress: string | null; createdAt: string; actorName: string | null; actorEmail: string | null };
type AuditStaff = { id: string; firstName: string | null; lastName: string | null; email: string };
type Period = "daily" | "weekly" | "monthly" | "yearly";

const money = (value: string | number, currency: string) => `${currency} ${Number(value).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateLabel = (value: string, period: Period) => period === "yearly"
  ? value
  : period === "monthly"
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-NG", { month: "short", year: "2-digit" })
    : period === "weekly"
      ? `Week of ${new Date(`${value}T00:00:00`).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`
      : new Date(`${value}T00:00:00`).toLocaleDateString("en-NG", { day: "numeric", month: "short" });
const localDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shiftLocalDays = (date: Date, days: number) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };

export default function AdminFinance({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [period, setPeriod] = useState<Period>("daily");
  const [startDate, setStartDate] = useState(() => localDateKey(shiftLocalDays(new Date(), -29)));
  const [endDate, setEndDate] = useState(() => localDateKey(new Date()));
  const [currency, setCurrency] = useState("NGN");
  const [data, setData] = useState<Analytics>({ summary: [], trend: [], pendingRefunds: 0, failedPayments: 0, period: "daily" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ledgerTab, setLedgerTab] = useState<"transactions" | "audit">("transactions");
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerStatus, setLedgerStatus] = useState("all");
  const [ledgerRecordType, setLedgerRecordType] = useState("all");
  const [ledgerModule, setLedgerModule] = useState("all");
  const [ledgerActor, setLedgerActor] = useState("all");
  const [ledgerStartDate, setLedgerStartDate] = useState("");
  const [ledgerEndDate, setLedgerEndDate] = useState("");
  const [ledgerPage, setLedgerPage] = useState(1);
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [activities, setActivities] = useState<AuditActivity[]>([]);
  const [auditStaff, setAuditStaff] = useState<AuditStaff[]>([]);
  const [ledgerTotal, setLedgerTotal] = useState(0);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState("");
  const [auditExporting, setAuditExporting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    const query = new URLSearchParams({ period, startDate, endDate });
    fetch(`${siteConfig.apiBaseUrl}/admin/finance/analytics?${query}`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as Analytics;
        if (!response.ok) throw new Error(result.error ?? "Financial analytics could not be loaded.");
        if (active) { setData(result); if (!result.summary.some((item) => item.currencyCode === currency) && result.summary[0]) setCurrency(result.summary[0].currencyCode); }
      })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Financial analytics could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [period, startDate, endDate]);

  useEffect(() => {
    let active = true;
    setLedgerLoading(true); setLedgerError("");
    const query = new URLSearchParams({ page: String(ledgerPage), search: ledgerSearch });
    if (ledgerStartDate) query.set("startDate", ledgerStartDate);
    if (ledgerEndDate) query.set("endDate", ledgerEndDate);
    if (ledgerTab === "transactions") { query.set("status", ledgerStatus); query.set("recordType", ledgerRecordType); }
    else { query.set("module", ledgerModule); if (ledgerActor !== "all") query.set("actorId", ledgerActor); }
    fetch(`${siteConfig.apiBaseUrl}/admin/finance/${ledgerTab}?${query}`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { transactions?: LedgerTransaction[]; activities?: AuditActivity[]; staff?: AuditStaff[]; total?: number; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Ledger records could not be loaded.");
        if (active) { setTransactions(result.transactions ?? []); setActivities(result.activities ?? []); setAuditStaff(result.staff ?? []); setLedgerTotal(result.total ?? 0); }
      })
      .catch((reason: unknown) => { if (active) setLedgerError(reason instanceof Error ? reason.message : "Ledger records could not be loaded."); })
      .finally(() => { if (active) setLedgerLoading(false); });
    return () => { active = false; };
  }, [ledgerTab, ledgerPage, ledgerSearch, ledgerStatus, ledgerRecordType, ledgerModule, ledgerActor, ledgerStartDate, ledgerEndDate]);

  const fetchFilteredAudit = async () => {
    const query = new URLSearchParams({ search: ledgerSearch, module: ledgerModule, page: "1" });
    if (ledgerActor !== "all") query.set("actorId", ledgerActor);
    if (ledgerStartDate) query.set("startDate", ledgerStartDate);
    if (ledgerEndDate) query.set("endDate", ledgerEndDate);
    const all: AuditActivity[] = [];
    let total = 0;
    let pageSize = 50;
    for (let page = 1; page <= Math.max(1, Math.ceil((total || 1) / pageSize)); page += 1) {
      query.set("page", String(page));
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/finance/audit?${query}`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as { activities?: AuditActivity[]; total?: number; pageSize?: number; error?: string };
      if (!response.ok) throw new Error(result.error ?? "The audit records could not be downloaded.");
      all.push(...(result.activities ?? []));
      total = result.total ?? 0;
      pageSize = result.pageSize ?? 50;
      if (all.length >= total || !(result.activities?.length)) break;
    }
    return all;
  };
  const auditQueryLabel = () => [ledgerModule === "all" ? "all-areas" : ledgerModule, ledgerStartDate || "all-dates", ledgerEndDate || "", new Date().toISOString().slice(0, 10)].filter(Boolean).join("-");
  const safeCsv = (value: unknown) => {
    const text = typeof value === "string" ? value : value == null ? "" : JSON.stringify(value);
    const guarded = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${guarded.replaceAll('"', '""')}"`;
  };
  const downloadAuditCsv = async () => {
    setAuditExporting(true); setLedgerError("");
    try {
      const rows = await fetchFilteredAudit();
      const header = ["Date", "Staff member", "Email", "Action", "Record type", "Record ID", "Before", "After", "IP address", "Request ID"];
      const lines = [header, ...rows.map((row) => [new Date(row.createdAt).toLocaleString("en-NG"), row.actorName ?? "System / removed user", row.actorEmail, row.action, row.entityType, row.entityId, row.beforeData, row.afterData, row.ipAddress, row.requestId])];
      const blob = new Blob([`\uFEFF${lines.map((line) => line.map(safeCsv).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `regal-activity-audit-${auditQueryLabel()}.csv`; anchor.click(); URL.revokeObjectURL(url);
    } catch (reason) { setLedgerError(reason instanceof Error ? reason.message : "The audit records could not be downloaded."); }
    finally { setAuditExporting(false); }
  };
  const printFilteredAudit = async () => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) { setLedgerError("Allow pop-ups for this site to print the audit report."); return; }
    setAuditExporting(true); setLedgerError("");
    try {
      const rows = await fetchFilteredAudit();
      const escapeHtml = (value: unknown) => String(value ?? "—").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
      const body = rows.map((row) => `<tr><td>${escapeHtml(new Date(row.createdAt).toLocaleString("en-NG"))}</td><td>${escapeHtml(row.actorName ?? "System / removed user")}<br><small>${escapeHtml(row.actorEmail)}</small></td><td>${escapeHtml(row.action)}</td><td>${escapeHtml(row.entityType)}<br><small>${escapeHtml(row.entityId)}</small></td><td><b>Before</b><pre>${escapeHtml(JSON.stringify(row.beforeData, null, 2))}</pre><b>After</b><pre>${escapeHtml(JSON.stringify(row.afterData, null, 2))}</pre></td><td>${escapeHtml(row.ipAddress)}</td><td>${escapeHtml(row.requestId)}</td></tr>`).join("");
      printWindow.document.write(`<!doctype html><html><head><title>Regal Empire Activity Audit</title><style>body{font:12px Arial,sans-serif;color:#222;padding:24px}h1{font:26px Georgia,serif;margin:0 0 6px}p{color:#555;margin:0 0 18px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;text-align:left;vertical-align:top}th{background:#eee;font-size:10px;letter-spacing:.06em}small{color:#555}pre{max-width:280px;white-space:pre-wrap;overflow-wrap:anywhere;font:9px/1.4 monospace;margin:4px 0 10px}@media print{body{padding:0}tr{break-inside:avoid}thead{display:table-header-group}}</style></head><body><h1>Activity Audit</h1><p>Regal Empire · ${escapeHtml(ledgerModule === "all" ? "All areas" : ledgerModule)} · ${escapeHtml(ledgerStartDate || "All dates")} to ${escapeHtml(ledgerEndDate || "Present")} · ${rows.length} records</p><table><thead><tr><th>DATE</th><th>STAFF MEMBER</th><th>ACTION</th><th>RECORD</th><th>CHANGES</th><th>IP</th><th>REQUEST</th></tr></thead><tbody>${body || `<tr><td colspan="7">No audit records match these filters.</td></tr>`}</tbody></table><script>window.onload=()=>window.print()</script></body></html>`);
      printWindow.document.close();
    } catch (reason) { printWindow.close(); setLedgerError(reason instanceof Error ? reason.message : "The audit report could not be prepared for printing."); }
    finally { setAuditExporting(false); }
  };

  const selectedSummary = data.summary.find((item) => item.currencyCode === currency) ?? data.summary[0];
  const trend = useMemo(() => data.trend.filter((item) => item.currencyCode === currency), [data.trend, currency]);
  const maxGross = Math.max(1, ...trend.flatMap((point) => [point.gross, point.refunds, point.expenses]));
  const bars = period === "daily" ? trend.filter((_, index) => index % 2 === 0 || index === trend.length - 1) : trend;
  const periodLabel = period === "daily" ? "DAY" : period === "weekly" ? "WEEK" : period === "monthly" ? "MONTH" : "YEAR";
  const selectCalendarPeriod = (value: Period) => {
    const today = new Date(); let start = new Date(today);
    if (value === "weekly") { const day = (today.getDay() + 6) % 7; start.setDate(today.getDate() - day); }
    if (value === "monthly") start = new Date(today.getFullYear(), today.getMonth(), 1);
    if (value === "yearly") start = new Date(today.getFullYear(), 0, 1);
    setPeriod(value); setStartDate(localDateKey(start)); setEndDate(localDateKey(today));
  };

  return <main className="admin-shell">
    <header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header>
    <AdminMenuBar user={user} />
    <section className="finance-page"><a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a><div className="finance-heading"><div><p className="admin-eyebrow">HOTEL FINANCE · PERFORMANCE</p><h1>Finance &amp; analytics</h1><p>Track room and service receipts, expenses, completed refunds, and payment activity.</p></div><div className="finance-heading-actions">{(user.isSuperAdministrator || user.permissions.includes("payments.manage")) && <a href="/admin/finance/daily-close/">DAILY CLOSE &amp; RECONCILIATION ↗</a>}{(user.isSuperAdministrator || user.permissions.includes("gateways.manage")) && <a href="/admin/payments/">PAYMENT GATEWAYS ↗</a>}<a href="/admin/refunds/">REFUND MANAGEMENT ↗</a><a href="/admin/expenses/">EXPENSES ↗</a></div></div>
      {error && <div className="finance-alert" role="alert">{error}<button type="button" onClick={() => window.location.reload()}>RETRY</button></div>}
      <section className="finance-controls finance-controls-range"><div className="finance-period-picker" data-tour="finance-period"><span>QUICK SELECT A PERIOD</span><div role="group" aria-label="Select calendar period">{(["daily", "weekly", "monthly", "yearly"] as Period[]).map((value) => <button type="button" key={value} className={period === value ? "active" : ""} aria-pressed={period === value} onClick={() => selectCalendarPeriod(value)}>{value.toUpperCase()}</button>)}</div><small className="finance-period-hint">Select a calendar period or enter exact dates</small></div><div className="finance-date-fields"><label>FROM<input type="date" value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} /></label><span>TO</span><label>UNTIL<input type="date" value={endDate} min={startDate} onChange={(event) => setEndDate(event.target.value)} /></label></div><label>CURRENCY<select value={currency} onChange={(event) => setCurrency(event.target.value)}>{(data.summary.length ? data.summary.map((item) => item.currencyCode) : ["NGN"]).map((code) => <option key={code} value={code}>{code}</option>)}</select></label></section>
      <section className="finance-kpis" data-tour="finance-kpis" aria-label="Financial summary"><article className="finance-kpi finance-kpi-primary"><span>GROSS RECEIPTS</span><b>{loading ? "—" : money(selectedSummary?.grossRevenue ?? 0, currency)}</b><small>{selectedSummary?.successfulPayments ?? 0} successful receipts · bookings and services</small></article><article className="finance-kpi"><span>COMPLETED REFUNDS</span><b>{loading ? "—" : money(selectedSummary?.refunds ?? 0, currency)}</b><small>{selectedSummary?.completedRefunds ?? 0} verified transfers</small></article><article className="finance-kpi finance-kpi-expense"><span>RECORDED EXPENSES</span><b>{loading ? "—" : money(selectedSummary?.expenses ?? 0, currency)}</b><small>{money(selectedSummary?.paidExpenses ?? 0, currency)} paid · {money(selectedSummary?.pendingExpenses ?? 0, currency)} pending</small></article><article className="finance-kpi"><span>NET RECEIPTS</span><b>{loading ? "—" : money(selectedSummary?.netRevenue ?? 0, currency)}</b><small>Gross receipts less completed refunds</small></article><article className="finance-kpi finance-kpi-net"><span>NET AFTER EXPENSES</span><b>{loading ? "—" : money(selectedSummary?.netAfterExpenses ?? 0, currency)}</b><small>Net receipts less recorded expenses</small></article><article className="finance-kpi"><span>AVERAGE RECEIPT</span><b>{loading ? "—" : money(selectedSummary?.averagePayment ?? 0, currency)}</b><small>Per successful receipt</small></article></section>
      <section className="finance-main-grid"><article className="finance-chart-card"><div className="finance-card-heading"><div><p className="admin-eyebrow">REVENUE TREND</p><h2>Receipts, refunds &amp; expenses</h2></div><span>{periodLabel} · {currency}</span></div>{loading ? <div className="finance-chart-empty">Loading report…</div> : bars.length ? <div className={`finance-chart finance-chart-${period}`} role="img" aria-label="Bar chart comparing collected income and completed refunds over time">{bars.map((point) => <div className="finance-chart-column" key={point.bucket} title={`${dateLabel(point.bucket, period)} · Receipts ${money(point.gross, currency)} · Refunds ${money(point.refunds, currency)} · Expenses ${money(point.expenses, currency)}`}><div className="finance-bar-stack"><i className="finance-bar-gross" style={{ height: `${Math.max(2, point.gross / maxGross * 100)}%` }} /><i className="finance-bar-refund" style={{ height: `${Math.max(point.refunds ? 2 : 0, point.refunds / maxGross * 100)}%` }} /><i className="finance-bar-expenses" style={{ height: `${Math.max(point.expenses ? 2 : 0, point.expenses / maxGross * 100)}%` }} /></div><small>{dateLabel(point.bucket, period)}</small></div>)}</div> : <div className="finance-chart-empty">No collected income or completed refunds in this period.</div>}<div className="finance-chart-legend"><span><i /> Income received</span><span><i /> Refunds completed</span><span><i /> Expenses recorded</span></div></article>
        <aside className="finance-activity-card"><p className="admin-eyebrow">FOLLOW-UP</p><h2>Needs attention</h2><a href="/admin/refunds/"><span>Pending refund requests</span><b>{loading ? "—" : data.pendingRefunds} <i>↗</i></b></a><a href="/admin/bookings/"><span>Failed payments in period</span><b>{loading ? "—" : data.failedPayments} <i>↗</i></b></a><p>Payment statuses are based on gateway verification. Refunds count only after staff record a successful manual transfer.</p></aside>
      </section>
    <section className={`finance-ledger-card finance-ledger-full${ledgerTab === "audit" ? " audit-print-mode" : ""}`} data-tour="finance-ledger"><div className="finance-ledger-toolbar"><div><p className="admin-eyebrow">FINANCIAL CONTROL</p><h2>Transactions &amp; activity audit</h2><p>Track booking receipts, service sales, refunds, expenses and staff actions in one place.</p></div><div className="finance-ledger-toolbar-actions">{ledgerTab === "audit"&&<div className="finance-audit-export-actions" data-tour="finance-audit-export"><button type="button" onClick={()=>void downloadAuditCsv()} disabled={auditExporting}>{auditExporting?"PREPARING…":"DOWNLOAD CSV ↓"}</button><button type="button" onClick={()=>void printFilteredAudit()} disabled={auditExporting}>{auditExporting?"PREPARING…":"PRINT REPORT ↗"}</button></div>}<div className="finance-ledger-tabs" role="tablist" aria-label="Financial records"><button type="button" role="tab" aria-selected={ledgerTab === "transactions"} className={ledgerTab === "transactions" ? "active" : ""} onClick={() => { setLedgerTab("transactions"); setLedgerPage(1); }}>All transactions</button><button type="button" role="tab" aria-selected={ledgerTab === "audit"} className={ledgerTab === "audit" ? "active" : ""} onClick={() => { setLedgerTab("audit"); setLedgerPage(1); }}>Activity audit</button></div></div></div>
        <div className="finance-ledger-filters"><label>SEARCH<input value={ledgerSearch} onChange={(event) => { setLedgerSearch(event.target.value); setLedgerPage(1); }} placeholder={ledgerTab === "transactions" ? "Reference, booking, guest, vendor" : "Staff, action, record type"} /></label>{ledgerTab === "transactions" ? <><label>RECORD TYPE<select value={ledgerRecordType} onChange={(event) => { setLedgerRecordType(event.target.value); setLedgerPage(1); }}><option value="all">Bookings, services &amp; expenses</option><option value="bookings">Hotel bookings</option><option value="services">Service sales</option><option value="expenses">Expenses</option><option value="refunds">Refunds</option></select></label><label>STATUS<select value={ledgerStatus} onChange={(event) => { setLedgerStatus(event.target.value); setLedgerPage(1); }}><option value="all">All statuses</option><option value="pending">Pending</option><option value="succeeded">Succeeded / paid</option><option value="failed">Failed</option><option value="processing">Processing</option></select></label></> : <><label>AREA<select value={ledgerModule} onChange={(event) => { setLedgerModule(event.target.value); setLedgerPage(1); }}><option value="all">All areas</option><option value="bookings">Bookings &amp; stays</option><option value="services">Services &amp; stock</option><option value="expenses">Expenses</option><option value="payments">Payments &amp; refunds</option><option value="staff">Staff &amp; access</option><option value="operations">Hotel operations</option></select></label><label>STAFF MEMBER<select value={ledgerActor} onChange={(event) => { setLedgerActor(event.target.value); setLedgerPage(1); }}><option value="all">All staff</option>{auditStaff.map((person) => <option key={person.id} value={person.id}>{[person.firstName, person.lastName].filter(Boolean).join(" ") || person.email}</option>)}</select></label></>}<label>FROM<input type="date" value={ledgerStartDate} max={ledgerEndDate || undefined} onChange={(event) => { setLedgerStartDate(event.target.value); setLedgerPage(1); }} /></label><label>TO<input type="date" value={ledgerEndDate} min={ledgerStartDate || undefined} onChange={(event) => { setLedgerEndDate(event.target.value); setLedgerPage(1); }} /></label><span>{ledgerTotal.toLocaleString()} RECORDS</span></div>
        {ledgerError && <div className="finance-ledger-error" role="alert">{ledgerError}</div>}
        {ledgerTab === "transactions" ? <div className="finance-ledger-scroll"><table><thead><tr><th>DATE</th><th>TYPE</th><th>STATUS</th><th>BOOKING / GUEST / VENDOR</th><th>RECORD REF</th><th>PAYMENT / GATEWAY</th><th>AMOUNT</th></tr></thead><tbody>{transactions.map((row) => <tr key={row.id}><td>{new Date(row.createdAt).toLocaleString("en-NG")}</td><td>{row.type}{row.refundReference ? ` · ${row.refundReference}` : ""}</td><td><span className={`finance-status finance-status-${row.status}`}>{row.status.replaceAll("_", " ")}</span></td><td>{row.bookingReference ?? "—"}<small className="finance-cell-sub">{row.guestName ?? "Guest / vendor unavailable"}</small></td><td>{row.paymentReference}</td><td>{row.transactionReference ?? "—"}<small className="finance-cell-sub">{row.providerCode ?? "Manual / unknown"}</small></td><td className={row.direction === "outflow" ? "finance-amount-outflow" : ""}>{row.direction === "outflow" ? "−" : "+"}{money(row.amount, row.currencyCode.trim())}</td></tr>)}</tbody></table>{!ledgerLoading && !transactions.length && <div className="finance-ledger-empty">No transactions match these filters.</div>}</div> : <div className="finance-ledger-scroll"><table><thead><tr><th>DATE</th><th>STAFF MEMBER</th><th>AREA / ACTION</th><th>RECORD</th><th>CHANGE DETAILS</th><th>IP ADDRESS</th><th>REQUEST</th></tr></thead><tbody>{activities.map((row) => <tr key={row.id}><td>{new Date(row.createdAt).toLocaleString("en-NG")}</td><td>{row.actorName ?? "System / removed user"}<small className="finance-cell-sub">{row.actorEmail ?? "No account"}</small></td><td>{row.action}</td><td>{row.entityType}<small className="finance-cell-sub">{row.entityId ?? "—"}</small></td><td><details className="finance-audit-details"><summary>View changes</summary><pre>{JSON.stringify({ before: row.beforeData, after: row.afterData }, null, 2)}</pre></details></td><td>{row.ipAddress ?? "—"}</td><td>{row.requestId ?? "—"}</td></tr>)}</tbody></table>{!ledgerLoading && !activities.length && <div className="finance-ledger-empty">No activity audit entries match this search.</div>}</div>}
        {ledgerLoading && <div className="finance-ledger-loading">Loading records…</div>}<div className="finance-ledger-pagination"><span>Page {ledgerPage} · Showing {ledgerTotal ? Math.min(ledgerPage * 50, ledgerTotal) - (ledgerPage - 1) * 50 : 0} of {ledgerTotal}</span><div><button type="button" disabled={ledgerPage <= 1 || ledgerLoading} onClick={() => setLedgerPage((page) => page - 1)}>PREVIOUS</button><button type="button" disabled={ledgerPage * 50 >= ledgerTotal || ledgerLoading} onClick={() => setLedgerPage((page) => page + 1)}>NEXT</button></div></div>
      </section>
      <section className="finance-ledger-card finance-ledger-summary"><div className="finance-card-heading"><div><p className="admin-eyebrow">REPORT DETAIL</p><h2>Activity by {period}</h2></div><span>{trend.length} {periodLabel}S</span></div>{loading ? <div className="finance-ledger-empty">Loading report…</div> : trend.length ? <div className="finance-ledger-scroll"><table><thead><tr><th>{period.toUpperCase()}</th><th>RECEIPTS</th><th>GROSS RECEIVED</th><th>REFUNDS</th><th>EXPENSES</th><th>NET AFTER EXPENSES</th></tr></thead><tbody>{[...trend].reverse().map((point) => <tr key={point.bucket}><td>{dateLabel(point.bucket, period)}</td><td>{point.payments}</td><td>{money(point.gross, currency)}</td><td>{money(point.refunds, currency)}</td><td>{money(point.expenses, currency)}</td><td>{money(point.gross - point.refunds - point.expenses, currency)}</td></tr>)}</tbody></table></div> : <div className="finance-ledger-empty">No financial activity to display for this period.</div>}</section>
      <footer className="finance-foot"><span>REGAL EMPIRE · FINANCE</span><span>Signed in as {user.email}</span></footer>
    </section>
  </main>;
}

