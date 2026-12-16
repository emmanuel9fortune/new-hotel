import { FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import { paymentProviderBrand } from "./paymentProviderBrand";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import { printBill } from "./printBill";
import "./admin-refunds.css";

type Refund = { id: string; paymentId: string; refundReference: string; amount: string; currencyCode: string; reason: string; status: string; transferReference: string | null; detailsAvailable: boolean; createdAt: string; completedAt: string | null };
type Payment = { id: string; paymentReference: string; providerCode: string | null; amount: string; currencyCode: string; status: string; receivedAt: string | null; createdAt: string; bookingReference: string | null; guestName: string | null; email: string | null; phone: string | null; checkIn: string | null; checkOut: string | null; roomTypeName: string | null; providerTransactionReference: string | null; refunds: Refund[]; refundedAmount: string };
type RefundDraft = { payment: Payment; amount: string; reason: string; guestName: string; guestPhone: string; guestEmail: string; bankName: string; accountName: string; accountNumber: string; idempotencyKey: string };
type RefundDetails = Pick<RefundDraft, "guestName" | "guestPhone" | "guestEmail" | "bankName" | "accountName" | "accountNumber">;
type ConfirmAction = { kind: "issue"; draft: RefundDraft } | { kind: "manual"; refund: Refund; status: "succeeded" | "failed"; transferReference: string };
const money = (amount: string | number, currency = "NGN") => `${currency.trim()} ${Number(amount).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const refundable = (payment: Payment) => Math.max(0, Math.round((Number(payment.amount) - Number(payment.refundedAmount)) * 100) / 100);

export default function AdminRefunds({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"payments" | "refunds">("payments");
  const [draft, setDraft] = useState<RefundDraft | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmAction | null>(null);
  const [viewingDetails, setViewingDetails] = useState<{ refund: Refund; details: RefundDetails } | null>(null);

  async function load() {
    setLoading(true);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/refunds`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as { payments?: Payment[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Refund records could not be loaded.");
      setPayments(result.payments ?? []);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Refund records could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  const filteredPayments = payments.filter((payment) => {
    const query = search.trim().toLowerCase();
    return !query || [payment.bookingReference ?? "", payment.paymentReference, payment.guestName ?? "", payment.email ?? "", payment.providerCode ?? ""].some((value) => value.toLowerCase().includes(query));
  });
  const allRefunds = payments.flatMap((payment) => payment.refunds.map((refund) => ({ ...refund, payment })));
  const canManageRefunds = user.isSuperAdministrator || user.permissions.includes("payments.manage");

  function openRefund(payment: Payment) {
    setDraft({ payment, amount: refundable(payment).toFixed(2), reason: "", guestName: payment.guestName ?? "", guestPhone: payment.phone ?? "", guestEmail: payment.email ?? "", bankName: "", accountName: payment.guestName ?? "", accountNumber: "", idempotencyKey: crypto.randomUUID() });
    setMessage("");
  }

  async function viewPayoutDetails(refund: Refund) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/refunds/${refund.id}/details`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as { details?: RefundDetails; error?: string };
      if (!response.ok || !result.details) throw new Error(result.error ?? "Payout details could not be loaded.");
      setViewingDetails({ refund, details: result.details });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Payout details could not be loaded."); }
    finally { setBusy(false); }
  }

  function requestRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setConfirmation({ kind: "issue", draft: { ...draft, amount: Number(draft.amount).toFixed(2), reason: draft.reason.trim() } });
  }

  async function confirmAction() {
    if (!confirmation) return;
    setBusy(true); setMessage("");
    try {
      const url = confirmation.kind === "issue" ? `${siteConfig.apiBaseUrl}/admin/payments/${confirmation.draft.payment.id}/refunds` : `${siteConfig.apiBaseUrl}/admin/refunds/${confirmation.refund.id}/manual-outcome`;
      const body = confirmation.kind === "issue"
        ? { amount: confirmation.draft.amount, reason: confirmation.draft.reason, idempotencyKey: confirmation.draft.idempotencyKey, guestName: confirmation.draft.guestName, guestPhone: confirmation.draft.guestPhone, guestEmail: confirmation.draft.guestEmail, bankName: confirmation.draft.bankName, accountName: confirmation.draft.accountName, accountNumber: confirmation.draft.accountNumber }
        : { status: confirmation.status, transferReference: confirmation.transferReference };
      const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Refund action could not be completed.");
      setMessage(result.message ?? "Refund action saved.");
      setConfirmation(null); setDraft(null);
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Refund action could not be completed."); }
    finally { setBusy(false); }
  }

  return <main className="admin-shell">
    <header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><a href="/admin/">Dashboard</a><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header><AdminMenuBar user={user} />
    <section className="refunds-page"><a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a>
      <div className="refunds-heading"><div><p className="admin-eyebrow">HOTEL FINANCE · PAYMENT OPERATIONS</p><h1>Refund management</h1><p>Staff record a request and the guest’s bank details. The manager sends the bank transfer separately, then staff record its outcome here.</p></div><div className="refunds-heading-actions"><a className="inventory-secondary-button" href="/admin/payments/">GATEWAY SETTINGS ↗</a><a className="inventory-secondary-button" href="/admin/bookings/">RESERVATIONS ↗</a></div></div>
      <div className="refunds-policy-note"><b>Manual bank transfer</b><span>The platform never initiates a refund or moves money. It securely stores the guest’s payout details for authorized staff; the manager sends the transfer from their account. Staff record success only after checking the transfer confirmation.</span></div>
      {message && <div className="refunds-message" role="status">{message}<button type="button" aria-label="Dismiss" onClick={() => setMessage("")}>×</button></div>}

      <div className="refunds-tabs" data-tour="refund-tabs" role="group" aria-label="Refund page sections">
        <button type="button" className={`refunds-tab${activeTab === "payments" ? " is-active" : ""}`} aria-pressed={activeTab === "payments"} onClick={() => setActiveTab("payments")}>REFUNDABLE PAYMENTS <span>{filteredPayments.length}</span></button>
        <button type="button" className={`refunds-tab${activeTab === "refunds" ? " is-active" : ""}`} aria-pressed={activeTab === "refunds"} onClick={() => setActiveTab("refunds")}>RECENT REFUNDS <span>{allRefunds.length}</span></button>
      </div>

      {activeTab === "payments" && <section className="refunds-card" data-tour="refund-list" id="refunds-payments-panel"><div className="refunds-card-heading"><div><p className="admin-eyebrow">PAID TRANSACTIONS</p><h2>Refundable payments</h2><small>{filteredPayments.length} of {payments.length} payment records</small></div><button type="button" onClick={() => void load()} disabled={loading || busy}>↻ Refresh</button></div>
        <label className="refunds-search"><span>SEARCH BY BOOKING, GUEST OR PAYMENT REFERENCE</span><input type="search" placeholder="Search payments…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {loading ? <div className="refunds-empty">Loading payment records…</div> : <div className="refunds-table-scroll"><table className="refunds-table"><thead><tr><th>BOOKING / GUEST</th><th>PAYMENT</th><th>PAID</th><th>REFUND BALANCE</th><th /></tr></thead><tbody>{filteredPayments.map((payment) => {
          const canRefund = canManageRefunds && ["successful", "partially_refunded"].includes(payment.status) && refundable(payment) > 0;
          const brand = payment.providerCode ? paymentProviderBrand[payment.providerCode as keyof typeof paymentProviderBrand] : null;
          return <tr key={payment.id}><td><b>{payment.bookingReference ?? payment.paymentReference}</b><span>{payment.guestName ?? "Guest details unavailable"}</span><small>{payment.roomTypeName ?? "Hotel stay"}{payment.checkIn && payment.checkOut ? ` · ${payment.checkIn} → ${payment.checkOut}` : ""}</small></td><td><span className={`refunds-provider${brand ? ` provider-${payment.providerCode}` : ""}`}>{brand && <img src={brand.logo} alt="" />}<b>{brand?.name ?? payment.providerCode ?? "Manual"}</b></span><small>{payment.status.replaceAll("_", " ")} · {payment.paymentReference}</small></td><td><b>{money(payment.amount, payment.currencyCode)}</b><small>{payment.receivedAt ? new Date(payment.receivedAt).toLocaleString("en-NG") : "Payment recorded"}</small></td><td><b className={refundable(payment) > 0 ? "refund-balance" : "refund-balance-empty"}>{money(refundable(payment), payment.currencyCode)}</b><small>{payment.refunds.length} refund request{payment.refunds.length === 1 ? "" : "s"}</small></td><td><button className="refunds-action" data-tour="refund-action" type="button" onClick={() => openRefund(payment)} disabled={!canRefund || busy}>{canRefund ? "START REFUND" : payment.status === "refunded" || refundable(payment) === 0 ? "FULLY REFUNDED" : "NOT REFUNDABLE"}</button></td></tr>;
        })}</tbody></table>{!filteredPayments.length && <div className="refunds-empty">No matching payments were found.</div>}</div>}
      </section>}

      {activeTab === "refunds" && <section className="refunds-card refunds-history-card" data-tour="refund-list" id="refunds-history-panel"><div className="refunds-card-heading"><div><p className="admin-eyebrow">REFUND REGISTER</p><h2>Recent refund requests</h2></div><span className="refunds-count">{allRefunds.length} RECORDS</span></div>
        {loading ? <div className="refunds-empty">Loading refund records…</div> : allRefunds.length ? <div className="refunds-table-scroll"><table className="refunds-table"><thead><tr><th>REFUND / BOOKING</th><th>REASON</th><th>AMOUNT</th><th>STATUS</th><th /></tr></thead><tbody>{allRefunds.map(({ payment, ...refund }) => <tr key={refund.id}><td><b>{refund.refundReference}</b><span>{payment.bookingReference ?? payment.paymentReference} · {payment.guestName ?? "Guest"}</span><small>{refund.transferReference ? `Transfer ref: ${refund.transferReference}` : "Manual bank transfer"}</small></td><td><span>{refund.reason}</span><small>{new Date(refund.createdAt).toLocaleString("en-NG")}</small></td><td><b>{money(refund.amount, refund.currencyCode)}</b></td><td><span className={`refund-state refund-${refund.status}`}>{refund.status.replaceAll("_", " ")}</span></td><td>{canManageRefunds && refund.detailsAvailable && <button className="refunds-action" type="button" disabled={busy} onClick={() => void viewPayoutDetails(refund)}>VIEW DETAILS</button>}{refund.status === "succeeded" && <button className="refunds-action" type="button" onClick={() => printBill({hotelName:siteConfig.hotel.name,hotelAddress:siteConfig.hotel.address,hotelPhone:siteConfig.hotel.primaryPhoneDisplay,hotelEmail:siteConfig.hotel.email,title:"Refund confirmation",reference:refund.refundReference,issuedAt:refund.completedAt,guestName:payment.guestName,guestEmail:payment.email,guestPhone:payment.phone,status:"Refund completed · manual transfer",paymentMethod:"Manual bank transfer",currencyCode:refund.currencyCode,lines:[{description:`Refund for ${payment.bookingReference??payment.paymentReference} · ${refund.reason}${refund.transferReference?` · Transfer ref ${refund.transferReference}`:""}`,quantity:1,amount:refund.amount}],totals:[{label:"Refund paid to guest",amount:refund.amount,emphasize:true}],note:"The hotel recorded the manual refund transfer as completed."})}>PRINT REFUND</button>}{canManageRefunds && refund.status === "pending" ? <button className="refunds-action" type="button" disabled={busy} onClick={() => setConfirmation({ kind: "manual", refund, status: "succeeded", transferReference: "" })}>RECORD OUTCOME</button> : refund.status !== "succeeded" ? <span className="refunds-no-action">—</span> : null}</td></tr>)}</tbody></table></div> : <div className="refunds-empty">No refunds have been requested yet.</div>}
      </section>}
      <footer className="refunds-foot"><span>REGAL EMPIRE · FINANCE</span><span>Signed in as {user.email}</span></footer>
    </section>

    {draft && <div className="refunds-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDraft(null); }}><section className="refunds-dialog" role="dialog" aria-modal="true" aria-labelledby="refund-draft-title"><button className="refunds-dialog-close" type="button" aria-label="Close refund form" onClick={() => setDraft(null)}>×</button><p className="admin-eyebrow">REFUND REQUEST · {draft.payment.bookingReference ?? draft.payment.paymentReference}</p><h2 id="refund-draft-title">Refund this payment</h2><p className="refunds-dialog-intro">Available balance: <b>{money(refundable(draft.payment), draft.payment.currencyCode)}</b></p><form onSubmit={requestRefund} className="refunds-form"><p className="admin-eyebrow refunds-form-section-title">GUEST REFUND DETAILS</p><label>GUEST FULL NAME<input value={draft.guestName} onChange={(event) => setDraft({ ...draft, guestName: event.target.value })} autoComplete="name" maxLength={160} required /></label><div className="refunds-form-pair"><label>PHONE NUMBER<input type="tel" value={draft.guestPhone} onChange={(event) => setDraft({ ...draft, guestPhone: event.target.value })} autoComplete="tel" maxLength={32} required /></label><label>EMAIL ADDRESS<input type="email" value={draft.guestEmail} onChange={(event) => setDraft({ ...draft, guestEmail: event.target.value })} autoComplete="email" maxLength={254} required /></label></div><p className="admin-eyebrow refunds-form-section-title">BANK TRANSFER DETAILS</p><label>BANK NAME<input value={draft.bankName} onChange={(event) => setDraft({ ...draft, bankName: event.target.value })} maxLength={120} required /></label><div className="refunds-form-pair"><label>ACCOUNT HOLDER NAME<input value={draft.accountName} onChange={(event) => setDraft({ ...draft, accountName: event.target.value })} maxLength={160} required /></label><label>ACCOUNT NUMBER<input type="text" inputMode="numeric" autoComplete="off" value={draft.accountNumber} onChange={(event) => setDraft({ ...draft, accountNumber: event.target.value.replace(/\D/g, "").slice(0, 20) })} pattern="[0-9]{6,20}" maxLength={20} required /></label></div><label>REFUND AMOUNT<input type="number" min="0.01" max={refundable(draft.payment).toFixed(2)} step="0.01" value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} required /></label><label>REASON<textarea value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} maxLength={500} rows={3} required placeholder="Add the reason for this refund" /></label><p className="refunds-manual-note">This records a pending refund request only. The manager sends the bank transfer separately; staff then record the verified outcome.</p><div className="refunds-dialog-actions"><button type="button" onClick={() => setDraft(null)}>BACK</button><button type="submit" className="is-primary">REVIEW REFUND</button></div></form></section></div>}

    {confirmation && <div className="refunds-backdrop refunds-confirm-backdrop" role="presentation"><section className="refunds-dialog refunds-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="refund-confirm-title" aria-describedby="refund-confirm-copy"><p className="admin-eyebrow">{confirmation.kind === "issue" ? "FINAL REVIEW" : "RECORD MANUAL TRANSFER"}</p><h2 id="refund-confirm-title">{confirmation.kind === "issue" ? "Create refund request?" : "Confirm this refund outcome?"}</h2><p id="refund-confirm-copy">{confirmation.kind === "issue" ? `A ${money(confirmation.draft.amount, confirmation.draft.payment.currencyCode)} refund request will be recorded as pending. No money will be sent by this platform. The manager will transfer it separately to the guest.` : "Only mark this complete after verifying that the manager sent the bank transfer to the guest. The refund balance is updated when you save."}</p>{confirmation.kind === "manual" && <div className="refunds-manual-confirm-fields"><label>OUTCOME<select value={confirmation.status} onChange={(event) => setConfirmation({ ...confirmation, status: event.target.value === "failed" ? "failed" : "succeeded" })}><option value="succeeded">Transfer completed</option><option value="failed">Transfer failed</option></select></label>{confirmation.status === "succeeded" && <label>BANK TRANSFER REFERENCE<input value={confirmation.transferReference} onChange={(event) => setConfirmation({ ...confirmation, transferReference: event.target.value })} required /></label>}</div>}<div className="refunds-dialog-actions"><button type="button" onClick={() => setConfirmation(null)} disabled={busy}>GO BACK</button><button type="button" className="is-danger" onClick={() => void confirmAction()} disabled={busy || confirmation.kind === "manual" && confirmation.status === "succeeded" && !confirmation.transferReference.trim()}>{busy ? "SAVING…" : confirmation.kind === "issue" ? "CREATE PENDING REQUEST" : "SAVE OUTCOME"}</button></div></section></div>}

    {viewingDetails && <div className="refunds-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setViewingDetails(null); }}><section className="refunds-dialog refunds-details-dialog" role="dialog" aria-modal="true" aria-labelledby="refund-details-title"><button className="refunds-dialog-close" type="button" aria-label="Close payout details" onClick={() => setViewingDetails(null)}>×</button><p className="admin-eyebrow">SENSITIVE PAYOUT DETAILS</p><h2 id="refund-details-title">Guest refund information</h2><p className="refunds-dialog-intro">Use these details only to send this recorded refund. Access to this information is logged.</p><dl className="refunds-details-grid"><div><dt>GUEST NAME</dt><dd>{viewingDetails.details.guestName}</dd></div><div><dt>PHONE</dt><dd><a href={`tel:${viewingDetails.details.guestPhone}`}>{viewingDetails.details.guestPhone}</a></dd></div><div><dt>EMAIL</dt><dd><a href={`mailto:${viewingDetails.details.guestEmail}`}>{viewingDetails.details.guestEmail}</a></dd></div><div><dt>BANK</dt><dd>{viewingDetails.details.bankName}</dd></div><div><dt>ACCOUNT HOLDER</dt><dd>{viewingDetails.details.accountName}</dd></div><div><dt>ACCOUNT NUMBER</dt><dd>{viewingDetails.details.accountNumber}</dd></div></dl><div className="refunds-dialog-actions"><button type="button" className="is-primary" onClick={() => setViewingDetails(null)}>CLOSE</button></div></section></div>}
  </main>;
}
