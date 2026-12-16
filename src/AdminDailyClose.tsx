import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-daily-close.css";

type DailyClose = { id: string; businessDate: string; status: "open" | "closed"; closeNotes: string | null; openedAt: string; closedAt: string | null; closedBy: string | null };
type CloseItem = { id: string; itemKey: string; category: string; sourceCode: string; label: string; currencyCode: string; direction: "inflow" | "outflow" | "info"; requiresActual: boolean; recordCount: number; expectedAmount: string; actualAmount: string | null; variance: number | null; externalReference: string | null; notes: string | null; resolutionNotes: string | null; resolvedBy: string | null; resolvedAt: string | null; state: "informational" | "missing" | "matched" | "mismatch" | "resolved" };
type CloseData = { close: DailyClose | null; items: CloseItem[]; canManage?: boolean; error?: string };
type LineDraft = { actualAmount: string; externalReference: string; notes: string; resolutionNotes: string };
const todayInLagos = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const formatDate = (value: string) => new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${value}T12:00:00+01:00`));
const money = (amount: number | string, currency: string) => `${currency.trim()} ${Number(amount).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const categoryLabel: Record<string, string> = { gateway_settlement: "Gateway settlement", cash_bank_receipt: "Cash & bank receipts", manual_refund: "Manual refunds", expense_payment: "Paid expenses", booking_total: "Booking value" };

export default function AdminDailyClose({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [businessDate, setBusinessDate] = useState(todayInLagos);
  const [data, setData] = useState<CloseData>({ close: null, items: [] });
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>({});
  const [closeNotes, setCloseNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const canManage = user.isSuperAdministrator || user.permissions.includes("payments.manage");

  async function request(path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${siteConfig.apiBaseUrl}${path}`, {
      method, credentials: "same-origin", cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json() as Record<string, unknown> & { error?: string };
    if (!response.ok) throw new Error(result.error ?? "The daily close request could not be completed.");
    return result;
  }

  async function load() {
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await request(`/admin/finance/daily-close?businessDate=${encodeURIComponent(businessDate)}`) as CloseData;
      setData(result);
      setCloseNotes(result.close?.closeNotes ?? "");
      setDrafts(Object.fromEntries(result.items.filter((item) => item.requiresActual).map((item) => [item.id, {
        actualAmount: item.actualAmount ?? "", externalReference: item.externalReference ?? "", notes: item.notes ?? "", resolutionNotes: item.resolutionNotes ?? "",
      }])));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Daily close records are unavailable.");
      setData({ close: null, items: [] });
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, [businessDate]);

  async function startClose() {
    setBusyId("start"); setError(""); setNotice("");
    try { const result = await request("/admin/finance/daily-close", "POST", { businessDate }) as { message?: string }; setNotice(result.message ?? "Daily close started."); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The daily close could not be started."); }
    finally { setBusyId(""); }
  }

  async function refreshTotals() {
    if (!data.close) return;
    setBusyId("refresh"); setError(""); setNotice("");
    try { const result = await request(`/admin/finance/daily-close/${data.close.id}/refresh`, "POST", {}) as { message?: string }; setNotice(result.message ?? "Expected totals refreshed."); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Expected totals could not be refreshed."); }
    finally { setBusyId(""); }
  }

  async function saveLine(item: CloseItem) {
    if (!data.close) return;
    const draft = drafts[item.id] ?? { actualAmount: "", externalReference: "", notes: "", resolutionNotes: "" };
    const actual = draft.actualAmount.trim() === "" ? null : Number(draft.actualAmount);
    const isMismatch = actual !== null && Math.abs(Math.round((actual - Number(item.expectedAmount)) * 100) / 100) > 0.01;
    setBusyId(item.id); setError(""); setNotice("");
    try {
      const result = await request(`/admin/finance/daily-close/${data.close.id}/items/${item.id}`, "PATCH", {
        actualAmount: actual, externalReference: draft.externalReference, notes: draft.notes,
        resolutionNotes: draft.resolutionNotes, resolveVariance: isMismatch && Boolean(draft.resolutionNotes.trim()),
      }) as { message?: string };
      setNotice(result.message ?? "Reconciliation entry saved."); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The reconciliation entry could not be saved."); }
    finally { setBusyId(""); }
  }

  async function closeDay() {
    if (!data.close) return;
    setBusyId("close"); setError(""); setNotice(""); setConfirmClose(false);
    try { const result = await request(`/admin/finance/daily-close/${data.close.id}/close`, "POST", { closeNotes }) as { message?: string }; setNotice(result.message ?? "Daily close completed."); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The business day could not be closed."); }
    finally { setBusyId(""); }
  }

  const totalsByCurrency = useMemo(() => {
    const totals = new Map<string, { inflow: number; outflow: number; booked: number }>();
    for (const item of data.items) {
      const current = totals.get(item.currencyCode) ?? { inflow: 0, outflow: 0, booked: 0 };
      if (item.direction === "inflow") current.inflow += Number(item.expectedAmount);
      else if (item.direction === "outflow") current.outflow += Number(item.expectedAmount);
      else current.booked += Number(item.expectedAmount);
      totals.set(item.currencyCode, current);
    }
    return [...totals.entries()];
  }, [data.items]);
  const missingCount = data.items.filter((item) => item.requiresActual && item.state === "missing").length;
  const mismatchCount = data.items.filter((item) => item.requiresActual && item.state === "mismatch").length;
  const resolvedCount = data.items.filter((item) => item.state === "resolved").length;
  const canFinalize = Boolean(data.close?.status === "open" && !missingCount && !mismatchCount);
  const grouped = useMemo(() => data.items.reduce<Record<string, CloseItem[]>>((groups, item) => { (groups[item.category] ??= []).push(item); return groups; }, {}), [data.items]);

  return <main className="admin-shell">
    <header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt=""/><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header>
    <AdminMenuBar user={user}/>
    <section className="daily-close-page">
      <a className="inventory-back-link" href="/admin/finance/">← FINANCE &amp; ANALYTICS</a>
      <header className="daily-close-hero"><div><p className="admin-eyebrow">FINANCE CONTROL · END OF DAY</p><h1>Daily close &amp; reconciliation</h1><p>Compare hotel records with gateway settlements, counted receipts, refund transfers, and paid expenses. Document every difference before locking the day.</p></div><div className="daily-close-date-control" data-tour="daily-close-date"><label>BUSINESS DATE<input type="date" value={businessDate} max={todayInLagos()} onChange={(event) => setBusinessDate(event.target.value)}/></label><small>{formatDate(businessDate)} · Africa/Lagos</small></div></header>
      {error && <div className="daily-close-alert" role="alert">{error}<button type="button" onClick={() => void load()}>RETRY</button></div>}
      {notice && <div className="daily-close-notice" role="status">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice("")}>×</button></div>}
      <section className="daily-close-summary" data-tour="daily-close-summary" aria-label="Daily close summary"><article><span>EXPECTED RECEIPTS</span><b>{loading ? "—" : totalsByCurrency.length ? totalsByCurrency.map(([code, total]) => money(total.inflow, code)).join(" · ") : "No receipts"}</b><small>Booking, folio, and service payments recorded today</small></article><article><span>RECORDED OUTFLOWS</span><b>{loading ? "—" : totalsByCurrency.length ? totalsByCurrency.map(([code, total]) => money(total.outflow, code)).join(" · ") : "No outflows"}</b><small>Completed manual refunds and expenses paid today</small></article><article><span>BOOKING VALUE CREATED</span><b>{loading ? "—" : totalsByCurrency.filter(([, total]) => total.booked > 0).map(([code, total]) => money(total.booked, code)).join(" · ") || "No new bookings"}</b><small>Confirmed stay totals created on this business date</small></article><article className={missingCount || mismatchCount ? "has-attention" : "is-clear"}><span>NEEDS REVIEW</span><b>{loading ? "—" : missingCount + mismatchCount}</b><small>{missingCount} missing actuals · {mismatchCount} unresolved differences · {resolvedCount} resolved</small></article></section>
      <section className="daily-close-register" data-tour="daily-close-lines"><div className="daily-close-register-head"><div><p className="admin-eyebrow">SOURCE-BY-SOURCE CONTROL</p><h2>{data.close?.status === "closed" ? "Closed business day" : data.close ? "Reconcile the records" : "Expected activity preview"}</h2><p>{data.close?.status === "closed" ? `Locked on ${data.close.closedAt ? new Date(data.close.closedAt).toLocaleString("en-NG", { timeZone: "Africa/Lagos" }) : ""}. This historical close is read-only.` : data.close ? "Enter the amounts from statements, bank records, or the counted cash drawer. Save a reason to resolve any variance." : "Review expected totals first. Start a close to save this date’s snapshot and enter actual statement amounts."}</p></div><div className="daily-close-head-actions"><a href="/admin/finance/">ALL FINANCIAL ACTIVITY ↗</a>{data.close?.status === "open" && canManage && <button type="button" onClick={() => void refreshTotals()} disabled={loading || Boolean(busyId)}>{busyId === "refresh" ? "REFRESHING…" : "↻ REFRESH EXPECTED TOTALS"}</button>}</div></div>
        {!loading && !data.close && canManage && <div className="daily-close-start"><div><b>Start this day’s close</b><small>This snapshots the expected amounts and creates an audit record. It does not alter payments or bookings.</small></div><button type="button" data-tour="daily-close-start" onClick={() => void startClose()} disabled={Boolean(busyId)}>{busyId === "start" ? "STARTING…" : "START DAILY CLOSE"}</button></div>}
        {!loading && !data.close && !canManage && <div className="daily-close-start"><div><b>No close has been started for this date.</b><small>Ask a manager with finance management access to start the reconciliation.</small></div></div>}
        {loading ? <div className="daily-close-empty">Loading financial sources…</div> : data.items.length ? <div className="daily-close-groups">{Object.entries(grouped).map(([category, items]) => <section className="daily-close-group" key={category}><header><div><p className="admin-eyebrow">{categoryLabel[category] ?? category}</p><small>{items.length} source line{items.length === 1 ? "" : "s"}</small></div></header><div className="daily-close-lines">{items.map((item) => {
          const draft = drafts[item.id] ?? { actualAmount: item.actualAmount ?? "", externalReference: item.externalReference ?? "", notes: item.notes ?? "", resolutionNotes: item.resolutionNotes ?? "" };
          const localActual = draft.actualAmount.trim() === "" ? null : Number(draft.actualAmount);
          const localVariance = localActual === null || !Number.isFinite(localActual) ? null : Math.round((localActual - Number(item.expectedAmount)) * 100) / 100;
          const showResolve = Boolean(data.close?.status === "open" && item.requiresActual && localVariance !== null && Math.abs(localVariance) > 0.01 && draft.resolutionNotes.trim());
          return <article className={`daily-close-line daily-close-line-${item.state}`} key={item.id || item.itemKey}>
            <div className="daily-close-line-main"><div className="daily-close-line-description"><b>{item.label}</b><small>{item.recordCount} record{item.recordCount === 1 ? "" : "s"} · {item.currencyCode.trim()}{item.direction === "outflow" ? " · outgoing" : item.direction === "info" ? " · reference only" : " · incoming"}</small></div><div className="daily-close-line-expected"><span>{item.direction === "outflow" ? "EXPECTED OUT" : item.direction === "info" ? "BOOKED VALUE" : "EXPECTED IN"}</span><b>{money(item.expectedAmount, item.currencyCode)}</b></div><span className={`daily-close-state daily-close-state-${item.state}`}>{item.state === "missing" ? "ACTUAL NEEDED" : item.state.replaceAll("_", " ")}</span></div>
            {item.requiresActual && <div className="daily-close-line-entry"><label>ACTUAL AMOUNT<input inputMode="decimal" type="number" min="0" step="0.01" disabled={!canManage || data.close?.status !== "open"} value={draft.actualAmount} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, actualAmount: event.target.value } }))} placeholder="Enter counted / settled amount"/></label><label>STATEMENT / TRANSFER REFERENCE<input maxLength={180} disabled={!canManage || data.close?.status !== "open"} value={draft.externalReference} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, externalReference: event.target.value } }))} placeholder="Optional statement or transfer reference"/></label><label className="daily-close-notes-field">NOTES<input maxLength={2000} disabled={!canManage || data.close?.status !== "open"} value={draft.notes} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, notes: event.target.value } }))} placeholder="Optional reconciliation note"/></label><div className="daily-close-line-bottom"><div className="daily-close-variance"><span>VARIANCE</span><b className={localVariance === null ? "" : Math.abs(localVariance) > 0.01 ? "is-variance" : "is-matched"}>{localVariance === null ? "Enter actual amount" : `${localVariance > 0 ? "+" : ""}${money(localVariance, item.currencyCode)}`}</b></div>{data.close?.status === "open" && canManage && <button type="button" onClick={() => void saveLine(item)} disabled={Boolean(busyId) || draft.actualAmount.trim() === ""}>{busyId === item.id ? "SAVING…" : showResolve ? "SAVE & RESOLVE DIFFERENCE" : "SAVE RECONCILIATION"}</button>}</div>{data.close?.status === "open" && item.state === "mismatch" && <label className="daily-close-resolution-field">REASON FOR DIFFERENCE<input maxLength={1200} disabled={!canManage} value={draft.resolutionNotes} onChange={(event) => setDrafts((current) => ({ ...current, [item.id]: { ...draft, resolutionNotes: event.target.value } }))} placeholder="Explain the fee, timing difference, correction, or follow-up"/><small>A difference stays unresolved until a reason is saved with it.</small></label>}</div>}
          </article>;
        })}</div></section>)}</div> : <div className="daily-close-empty">No financial source records were found for this date. A manager can still start and close an empty day.</div>}
        {data.close?.status === "open" && canManage && <section className="daily-close-finalize" data-tour="daily-close-finalize"><label>DAY-CLOSE NOTES<textarea maxLength={3000} rows={3} value={closeNotes} onChange={(event) => setCloseNotes(event.target.value)} placeholder="Optional handover notes for the manager or next shift"/></label><div><small>{missingCount || mismatchCount ? "All source lines must have an actual amount, and every difference must be explained, before you can close this day." : "All source lines are reconciled. You can now lock this business date."}</small><button type="button" disabled={!canFinalize || Boolean(busyId)} onClick={() => setConfirmClose(true)}>REVIEW &amp; CLOSE DAY</button></div></section>}
        {data.close?.status === "closed" && <div className="daily-close-closed-banner"><span>✓</span><div><b>Day closed and locked</b><small>This close is preserved as an audit record. Source entries can no longer be edited.</small></div><button type="button" onClick={() => window.print()}>PRINT CLOSE REPORT</button></div>}
      </section>
      <footer className="finance-foot"><span>REGAL EMPIRE · DAILY FINANCE CLOSE</span><span>Signed in as {user.email}</span></footer>
    </section>
    {confirmClose && <div className="daily-close-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyId) setConfirmClose(false); }}><section className="daily-close-dialog" role="alertdialog" aria-modal="true" aria-labelledby="daily-close-confirm-title"><p className="admin-eyebrow">FINAL DAILY REVIEW</p><h2 id="daily-close-confirm-title">Close {formatDate(businessDate)}?</h2><p>This locks the daily reconciliation, including all source amounts and notes. Review the totals before confirming.</p><div><button type="button" onClick={() => setConfirmClose(false)} disabled={Boolean(busyId)}>KEEP REVIEWING</button><button type="button" onClick={() => void closeDay()} disabled={Boolean(busyId)}>{busyId === "close" ? "CLOSING…" : "CONFIRM & LOCK DAY"}</button></div></section></div>}
  </main>;
}
