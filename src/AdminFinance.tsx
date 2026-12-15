import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-finance.css";

type Summary = { currencyCode: string; grossRevenue: string; refunds: string; netRevenue: string; successfulPayments: number; completedRefunds: number; averagePayment: string };
type Trend = { bucket: string; currencyCode: string; gross: number; refunds: number; payments: number; refundCount: number };
type Analytics = { period: string; startDate?: string; endDate?: string; summary: Summary[]; trend: Trend[]; pendingRefunds: number; failedPayments: number; error?: string };
type LedgerTransaction = { id: string; type: string; status: string; transactionReference: string | null; createdAt: string; processedAt: string | null; amount: string; currencyCode: string; paymentReference: string; providerCode: string | null; paymentStatus: string; bookingReference: string | null; guestName: string | null; refundReference: string | null };
type AuditActivity = { id: string; action: string; entityType: string; entityId: string | null; beforeData: unknown; afterData: unknown; requestId: string | null; createdAt: string; actorName: string | null; actorEmail: string | null };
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
  const [ledgerPage, setLedgerPage] = useState(1);
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [activities, setActivities] = useState<AuditActivity[]>([]);
  const [ledgerTotal, setLedgerTotal] = useState(0);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState("");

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
    if (ledgerTab === "transactions") query.set("status", ledgerStatus);
    fetch(`${siteConfig.apiBaseUrl}/admin/finance/${ledgerTab}?${query}`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { transactions?: LedgerTransaction[]; activities?: AuditActivity[]; total?: number; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Ledger records could not be loaded.");
        if (active) { setTransactions(result.transactions ?? []); setActivities(result.activities ?? []); setLedgerTotal(result.total ?? 0); }
      })
      .catch((reason: unknown) => { if (active) setLedgerError(reason instanceof Error ? reason.message : "Ledger records could not be loaded."); })
      .finally(() => { if (active) setLedgerLoading(false); });
    return () => { active = false; };
  }, [ledgerTab, ledgerPage, ledgerSearch, ledgerStatus]);

  const selectedSummary = data.summary.find((item) => item.currencyCode === currency) ?? data.summary[0];
  const trend = useMemo(() => data.trend.filter((item) => item.currencyCode === currency), [data.trend, currency]);
  const maxGross = Math.max(1, ...trend.map((point) => point.gross));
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
    <section className="finance-page"><a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a><div className="finance-heading"><div><p className="admin-eyebrow">HOTEL FINANCE · PERFORMANCE</p><h1>Finance &amp; analytics</h1><p>Track verified booking income, completed manual refunds, and payment activity.</p></div><div className="finance-heading-actions">{(user.isSuperAdministrator || user.permissions.includes("gateways.manage")) && <a href="/admin/payments/">PAYMENT GATEWAYS ↗</a>}<a href="/admin/refunds/">REFUND MANAGEMENT ↗</a></div></div>
      {error && <div className="finance-alert" role="alert">{error}<button type="button" onClick={() => window.location.reload()}>RETRY</button></div>}
      <section className="finance-controls finance-controls-range"><div className="finance-period-picker" data-tour="finance-period"><span>QUICK SELECT A PERIOD</span><div role="group" aria-label="Select calendar period">{(["daily", "weekly", "monthly", "yearly"] as Period[]).map((value) => <button type="button" key={value} className={period === value ? "active" : ""} aria-pressed={period === value} onClick={() => selectCalendarPeriod(value)}>{value.toUpperCase()}</button>)}</div><small className="finance-period-hint">Select a calendar period or enter exact dates</small></div><div className="finance-date-fields"><label>FROM<input type="date" value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} /></label><span>TO</span><label>UNTIL<input type="date" value={endDate} min={startDate} onChange={(event) => setEndDate(event.target.value)} /></label></div><label>CURRENCY<select value={currency} onChange={(event) => setCurrency(event.target.value)}>{(data.summary.length ? data.summary.map((item) => item.currencyCode) : ["NGN"]).map((code) => <option key={code} value={code}>{code}</option>)}</select></label></section>
      <section className="finance-kpis" data-tour="finance-kpis" aria-label="Financial summary"><article className="finance-kpi finance-kpi-primary"><span>GROSS PAYMENTS</span><b>{loading ? "—" : money(selectedSummary?.grossRevenue ?? 0, currency)}</b><small>{selectedSummary?.successfulPayments ?? 0} successful transactions</small></article><article className="finance-kpi"><span>COMPLETED REFUNDS</span><b>{loading ? "—" : money(selectedSummary?.refunds ?? 0, currency)}</b><small>{selectedSummary?.completedRefunds ?? 0} verified transfers</small></article><article className="finance-kpi"><span>NET RECEIPTS</span><b>{loading ? "—" : money(selectedSummary?.netRevenue ?? 0, currency)}</b><small>Gross receipts less completed refunds</small></article><article className="finance-kpi"><span>AVERAGE PAYMENT</span><b>{loading ? "—" : money(selectedSummary?.averagePayment ?? 0, currency)}</b><small>Per successful transaction</small></article></section>
      <section className="finance-main-grid"><article className="finance-chart-card"><div className="finance-card-heading"><div><p className="admin-eyebrow">REVENUE TREND</p><h2>Payments and refunds</h2></div><span>{periodLabel} · {currency}</span></div>{loading ? <div className="finance-chart-empty">Loading report…</div> : bars.length ? <div className={`finance-chart finance-chart-${period}`} role="img" aria-label="Bar chart comparing successful payments and completed refunds over time">{bars.map((point) => <div className="finance-chart-column" key={point.bucket} title={`${dateLabel(point.bucket, period)} · Gross ${money(point.gross, currency)} · Refunds ${money(point.refunds, currency)}`}><div className="finance-bar-stack"><i className="finance-bar-gross" style={{ height: `${Math.max(2, point.gross / maxGross * 100)}%` }} /><i className="finance-bar-refund" style={{ height: `${Math.max(point.refunds ? 2 : 0, point.refunds / maxGross * 100)}%` }} /></div><small>{dateLabel(point.bucket, period)}</small></div>)}</div> : <div className="finance-chart-empty">No successful payments or completed refunds in this period.</div>}<div className="finance-chart-legend"><span><i /> Payments received</span><span><i /> Refunds completed</span></div></article>
        <aside className="finance-activity-card"><p className="admin-eyebrow">FOLLOW-UP</p><h2>Needs attention</h2><a href="/admin/refunds/"><span>Pending refund requests</span><b>{loading ? "—" : data.pendingRefunds} <i>↗</i></b></a><a href="/admin/bookings/"><span>Failed payments in period</span><b>{loading ? "—" : data.failedPayments} <i>↗</i></b></a><p>Payment statuses are based on gateway verification. Refunds count only after staff record a successful manual transfer.</p></aside>
      </section>
      <section className="finance-ledger-card finance-ledger-full" data-tour="finance-ledger"><div className="finance-ledger-toolbar"><div><p className="admin-eyebrow">FINANCIAL CONTROL</p><h2>Transactions &amp; activity audit</h2><p>Review payment attempts, refunds, and recorded staff actions.</p></div><div className="finance-ledger-tabs" role="tablist" aria-label="Financial records"><button type="button" role="tab" aria-selected={ledgerTab === "transactions"} className={ledgerTab === "transactions" ? "active" : ""} onClick={() => { setLedgerTab("transactions"); setLedgerPage(1); }}>All transactions</button><button type="button" role="tab" aria-selected={ledgerTab === "audit"} className={ledgerTab === "audit" ? "active" : ""} onClick={() => { setLedgerTab("audit"); setLedgerPage(1); }}>Activity audit</button></div></div>
        <div className="finance-ledger-filters"><label>SEARCH<input value={ledgerSearch} onChange={(event) => { setLedgerSearch(event.target.value); setLedgerPage(1); }} placeholder={ledgerTab === "transactions" ? "Reference, booking, guest" : "Staff, action, record type"} /></label>{ledgerTab === "transactions" && <label>STATUS<select value={ledgerStatus} onChange={(event) => { setLedgerStatus(event.target.value); setLedgerPage(1); }}><option value="all">All statuses</option><option value="pending">Pending</option><option value="succeeded">Succeeded</option><option value="failed">Failed</option><option value="processing">Processing</option></select></label>}<span>{ledgerTotal.toLocaleString()} RECORDS</span></div>
        {ledgerError && <div className="finance-ledger-error" role="alert">{ledgerError}</div>}
        {ledgerTab === "transactions" ? <div className="finance-ledger-scroll"><table><thead><tr><th>DATE</th><th>TYPE</th><th>STATUS</th><th>BOOKING / GUEST</th><th>PAYMENT REF</th><th>GATEWAY REF</th><th>AMOUNT</th></tr></thead><tbody>{transactions.map((row) => <tr key={row.id}><td>{new Date(row.createdAt).toLocaleString("en-NG")}</td><td>{row.type}{row.refundReference ? ` · ${row.refundReference}` : ""}</td><td><span className={`finance-status finance-status-${row.status}`}>{row.status.replaceAll("_", " ")}</span></td><td>{row.bookingReference ?? "—"}<small className="finance-cell-sub">{row.guestName ?? "Guest unavailable"}</small></td><td>{row.paymentReference}</td><td>{row.transactionReference ?? "—"}<small className="finance-cell-sub">{row.providerCode ?? "Manual / unknown"}</small></td><td>{money(row.amount, row.currencyCode.trim())}</td></tr>)}</tbody></table>{!ledgerLoading && !transactions.length && <div className="finance-ledger-empty">No transactions match these filters.</div>}</div> : <div className="finance-ledger-scroll"><table><thead><tr><th>DATE</th><th>STAFF MEMBER</th><th>ACTION</th><th>RECORD</th><th>CHANGE DETAILS</th><th>REQUEST</th></tr></thead><tbody>{activities.map((row) => <tr key={row.id}><td>{new Date(row.createdAt).toLocaleString("en-NG")}</td><td>{row.actorName ?? "System / removed user"}<small className="finance-cell-sub">{row.actorEmail ?? "No account"}</small></td><td>{row.action}</td><td>{row.entityType}<small className="finance-cell-sub">{row.entityId ?? "—"}</small></td><td><details className="finance-audit-details"><summary>View changes</summary><pre>{JSON.stringify({ before: row.beforeData, after: row.afterData }, null, 2)}</pre></details></td><td>{row.requestId ?? "—"}</td></tr>)}</tbody></table>{!ledgerLoading && !activities.length && <div className="finance-ledger-empty">No activity audit entries match this search.</div>}</div>}
        {ledgerLoading && <div className="finance-ledger-loading">Loading records…</div>}<div className="finance-ledger-pagination"><span>Page {ledgerPage} · Showing {ledgerTotal ? Math.min(ledgerPage * 50, ledgerTotal) - (ledgerPage - 1) * 50 : 0} of {ledgerTotal}</span><div><button type="button" disabled={ledgerPage <= 1 || ledgerLoading} onClick={() => setLedgerPage((page) => page - 1)}>PREVIOUS</button><button type="button" disabled={ledgerPage * 50 >= ledgerTotal || ledgerLoading} onClick={() => setLedgerPage((page) => page + 1)}>NEXT</button></div></div>
      </section>
      <section className="finance-ledger-card finance-ledger-summary"><div className="finance-card-heading"><div><p className="admin-eyebrow">REPORT DETAIL</p><h2>Activity by {period}</h2></div><span>{trend.length} {periodLabel}S</span></div>{loading ? <div className="finance-ledger-empty">Loading report…</div> : trend.length ? <div className="finance-ledger-scroll"><table><thead><tr><th>{period.toUpperCase()}</th><th>PAYMENTS</th><th>GROSS RECEIVED</th><th>REFUNDS</th><th>NET RECEIPTS</th></tr></thead><tbody>{[...trend].reverse().map((point) => <tr key={point.bucket}><td>{dateLabel(point.bucket, period)}</td><td>{point.payments}</td><td>{money(point.gross, currency)}</td><td>{money(point.refunds, currency)}</td><td>{money(point.gross - point.refunds, currency)}</td></tr>)}</tbody></table></div> : <div className="finance-ledger-empty">No financial activity to display for this period.</div>}</section>
      <footer className="finance-foot"><span>REGAL EMPIRE · FINANCE</span><span>Signed in as {user.email}</span></footer>
    </section>
  </main>;
}
