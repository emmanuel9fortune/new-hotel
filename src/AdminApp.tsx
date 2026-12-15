import { Fragment, FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import AdminInventory from "./AdminInventory";
import AdminReservations from "./AdminReservations";
import AdminPaymentGateways from "./AdminPaymentGateways";
import AdminRefunds from "./AdminRefunds";
import AdminGuests from "./AdminGuests";
import AdminOperations from "./AdminOperations";
import AdminSiteSettings from "./AdminSiteSettings";
import AdminFinance from "./AdminFinance";
import AdminExpenses from "./AdminExpenses";
import AdminMenuBar from "./AdminMenuBar";
import AdminStaffAccess, { AdminInviteAccept } from "./AdminStaffAccess";
import AdminStaffActivity from "./AdminStaffActivity";
import AdminSecurity from "./AdminSecurity";
import AdminFolios from "./AdminFolios";
import AdminServiceSales from "./AdminServiceSales";
import AdminServiceCatalog from "./AdminServiceCatalog";
import "./admin.css";
import "./admin-overview-mobile.css";

type SessionUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  isSuperAdministrator: boolean;
  roles: string[];
  permissions: string[];
};
type SessionResponse = { authenticated?: boolean; user?: SessionUser; error?: string; field?: "email" | "password" | "account" };
type OverviewFinance = { summary: Array<{ currencyCode: string; grossRevenue: string; refunds: string; netRevenue: string; successfulPayments: number }>; pendingRefunds: number; failedPayments: number; error?: string };

const adminModules = [
  ["01", "Room inventory", "Physical rooms, room types, pricing and daily availability"],
  ["02", "Reservations", "Booking requests, confirmation, check-in and check-out"],
  ["03", "Guests", "Guest profiles, stay history and contact details"],
  ["04", "Payments", "Gateway settings, transactions and refund records"],
  ["05", "Hotel operations", "Housekeeping tasks and maintenance workflows"],
  ["06", "Staff access", "Create staff accounts, assign roles and manage permissions"],
  ["07", "Refund management", "Process refunds manually and record verified outcomes"],
  ["08", "Finance & analytics", "Revenue, completed refunds, payment trends and financial follow-up"],
  ["09", "Guest billing", "Stay folios, in-hotel charges, payments and final invoices"],
  ["10", "Service bills", "Department sales, guest charges and paid or unpaid status"],
  ["11", "Service catalog & stock", "Create restaurant, bar, spa and laundry items and manage stock"],
  ["12", "Expenses", "Record hotel costs, track pending payments and review expense history"],
  ["13", "Site settings", "Hotel profile, media and public site information"],
];
const modulePermissions: Record<string, string[]> = {
  "01": ["rooms.read"], "02": ["bookings.read"], "03": ["guests.read"], "04": ["gateways.manage"],
  "05": ["housekeeping.read", "maintenance.read"], "06": ["staff.manage"],
  "07": ["payments.read"], "08": ["payments.read"], "09": ["folios.read"],
  "10": ["service_sales.read"], "11": ["service_catalog.read"], "12": ["payments.read"], "13": ["settings.manage"],
};

export default function AdminApp() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [busy, setBusy] = useState(false);
  const [formMessage, setFormMessage] = useState("");
  const [overviewFinance, setOverviewFinance] = useState<OverviewFinance | null>(null);

  async function loadSession() {
    setLoading(true);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/auth/session`, { credentials: "same-origin", cache: "no-store" });
      const data = await response.json() as SessionResponse;
      setSession(response.ok && data.authenticated ? data.user ?? null : null);
    } catch {
      setSession(null);
      setFormMessage("The staff portal is not reachable right now. Please try again shortly.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadSession(); }, []);

  useEffect(() => {
    if (!session) { setOverviewFinance(null); return; }
    let active = true;
    fetch(`${siteConfig.apiBaseUrl}/admin/finance/analytics?period=30d`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as OverviewFinance;
        if (response.ok && active) setOverviewFinance(result);
      }).catch(() => undefined);
    return () => { active = false; };
  }, [session?.id]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    const validEmail = /^\S+@\S+\.\S+$/.test(normalizedEmail) && normalizedEmail.length <= 254;
    setEmail(normalizedEmail);
    setEmailError(validEmail ? "" : "Enter a valid email address.");
    setPasswordError(password ? "" : "Enter your password.");
    setFormMessage("");
    if (!validEmail || !password) return;
    setBusy(true);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/auth/login`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });
      const data = await response.json() as SessionResponse;
      if (!response.ok) {
        if (data.field === "email") setEmailError(data.error ?? "Check this email address.");
        else if (data.field === "password") setPasswordError(data.error ?? "Check this password.");
        else setFormMessage(data.error ?? "We couldn’t sign you in. Please try again.");
        return;
      }
      setPassword("");
      setShowPassword(false);
      await loadSession();
    } catch {
      setFormMessage("The staff portal is not reachable right now. Please try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/auth/logout`, { method: "POST", credentials: "same-origin" });
      if (response.ok) setSession(null);
      else setFormMessage("The session could not be revoked right now. Please try again.");
    } catch {
      setFormMessage("The session could not be revoked right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (window.location.pathname.startsWith("/admin/accept-invite")) return <AdminInviteAccept />;

  if (loading) return <main className="admin-loading"><span className="admin-spinner" />Loading secure staff portal</main>;

  if (!session) return <main className="admin-auth-page">
    <section className="admin-auth-image" aria-label="Regal Empire Luxury Hotel">
      <img src={`${siteConfig.assetsBaseUrl}/2026/07/Lobby-e1783618203973-780x644.webp`} alt="The Regal Empire hotel lobby" />
      <div className="admin-image-shade" />
      <a href="/" className="admin-brand-lockup"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE<small>LUXURY HOTEL · AUCHI</small></span></a>
      <div className="admin-image-copy"><p>THE HOUSE OF REGAL EMPIRE</p><h1>Exceptional stays<br /><em>begin with care.</em></h1><span>STAFF &amp; MANAGEMENT PORTAL</span></div>
    </section>
    <section className="admin-auth-panel">
      <div className="admin-auth-content">
        <a href="/" className="admin-mobile-brand">REGAL EMPIRE <span>· STAFF PORTAL</span></a>
        <p className="admin-eyebrow">SECURE STAFF ACCESS</p>
        <h2>Welcome back.</h2>
        <p className="admin-auth-intro">Sign in with your hotel staff account to manage daily operations.</p>
        <form className="admin-login-form" onSubmit={signIn} noValidate>
          <label htmlFor="admin-email">EMAIL ADDRESS</label>
          <input id="admin-email" type="email" autoComplete="username" value={email} onChange={(event) => { setEmail(event.target.value); setEmailError(""); setFormMessage(""); }} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? "admin-email-error" : undefined} required maxLength={254} />
          {emailError && <p className="admin-field-error" id="admin-email-error" role="alert">{emailError}</p>}
          <label htmlFor="admin-password">PASSWORD</label>
          <div className={`admin-password-wrap${passwordError ? " has-error" : ""}`}>
            <input id="admin-password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setPasswordError(""); setFormMessage(""); }} aria-invalid={Boolean(passwordError)} aria-describedby={passwordError ? "admin-password-error" : undefined} required maxLength={128} />
            <button className="admin-password-toggle" type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>{showPassword ? "Hide" : "Show"}</button>
          </div>
          {passwordError && <p className="admin-field-error" id="admin-password-error" role="alert">{passwordError}</p>}
          {formMessage && <p className="admin-form-message" role="alert">{formMessage}</p>}
          <button type="submit" disabled={busy}>{busy ? "SIGNING IN…" : "SIGN IN TO YOUR ACCOUNT"}<span>↗</span></button>
        </form>
        <div className="admin-auth-foot"><span>◈</span><p>Your connection is protected. Never share your staff password.</p></div>
        <a className="admin-back-link" href="/">← Back to the hotel website</a>
      </div>
    </section>
  </main>;

  const canOpen = (...permissions: string[]) => session.isSuperAdministrator || permissions.some((permission) => session.permissions.includes(permission));
  const requestedPage = window.location.pathname;
  const requiredPagePermissions: Array<[string, string[]]> = [
    ["/admin/inventory", ["rooms.read"]], ["/admin/bookings", ["bookings.read"]], ["/admin/guests", ["guests.read"]],
    ["/admin/operations", ["housekeeping.read", "maintenance.read"]], ["/admin/staff", ["staff.manage"]], ["/admin/staff-activity", ["staff.manage"]],
    ["/admin/settings", ["settings.manage"]], ["/admin/expenses", ["payments.read"]], ["/admin/finance", ["payments.read"]], ["/admin/refunds", ["payments.read"]],
    ["/admin/payments", ["gateways.manage"]],
    ["/admin/folios", ["folios.read"]],
    ["/admin/service-sales", ["service_sales.read"]],
    ["/admin/service-catalog", ["service_catalog.read"]],
  ];
  const restrictedPage = requiredPagePermissions.find(([prefix]) => requestedPage.startsWith(prefix));
  if (restrictedPage && !canOpen(...restrictedPage[1])) return <main className="admin-shell"><header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt=""/><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span>{session.firstName} {session.lastName}</span><button type="button" onClick={() => void signOut()}>Sign out ↗</button></div></header><AdminMenuBar user={session}/><section className="admin-dashboard"><p className="admin-eyebrow">ACCESS RESTRICTED</p><h1>You don’t have access to this page.</h1><p>Your account has not been assigned the permission needed to open this section.</p><a className="admin-access-primary" href="/admin/">RETURN TO YOUR DASHBOARD ↗</a></section></main>;

  if (window.location.pathname.startsWith("/admin/inventory")) {
    return <AdminInventory user={session} onSignOut={() => void signOut()} signingOut={busy} />;
  }
  if (window.location.pathname.startsWith("/admin/bookings")) return <AdminReservations user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/guests")) return <AdminGuests user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/operations")) return <AdminOperations user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/staff-activity")) return <AdminStaffActivity user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/staff")) return <AdminStaffAccess user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/security")) return <AdminSecurity user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/settings")) return <AdminSiteSettings user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/finance")) return <AdminFinance user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/expenses")) return <AdminExpenses user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/refunds")) return <AdminRefunds user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/payments")) return <AdminPaymentGateways user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/folios")) return <AdminFolios user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/service-sales")) return <AdminServiceSales user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/service-catalog")) return <AdminServiceCatalog user={session} onSignOut={() => void signOut()} />;

  return <main className="admin-shell">
    <header className="admin-topbar">
      <a href="/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a>
      <div className="admin-top-user"><span className="admin-user-avatar">{session.firstName.slice(0, 1)}{session.lastName.slice(0, 1)}</span><span className="admin-user-name">{session.firstName} {session.lastName}<small>{session.isSuperAdministrator ? "SUPER ADMINISTRATOR" : session.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><button type="button" onClick={() => void signOut()} disabled={busy}>Sign out ↗</button></div>
    </header>
    <AdminMenuBar user={session}/>
    <section className="admin-dashboard">
      <p className="admin-eyebrow">HOTEL MANAGEMENT · AUCHI, EDO STATE</p>
      <div className="admin-dashboard-heading"><div><h1>Good day, {session.firstName}.</h1><p>Your secure staff portal is ready. Choose an operational area to continue.</p></div><span className="admin-secure-badge"><i /> ACCOUNT SECURE</span></div>
      {overviewFinance && <section className="admin-overview-finance"><div className="admin-overview-finance-head"><div><p className="admin-eyebrow">FINANCE SNAPSHOT · LAST 30 DAYS</p><h2>Hotel performance</h2></div><a href="/admin/finance/">VIEW FULL ANALYTICS ↗</a></div><div className="admin-overview-finance-grid">{(() => { const summary = overviewFinance.summary.find((item) => item.currencyCode === "NGN") ?? overviewFinance.summary[0]; const currency = summary?.currencyCode ?? "NGN"; const amount = (value: string | number) => `${currency} ${Number(value).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; return <><article><span>GROSS RECEIPTS</span><b>{amount(summary?.grossRevenue ?? 0)}</b><small>{summary?.successfulPayments ?? 0} successful receipts</small></article><article><span>COMPLETED REFUNDS</span><b>{amount(summary?.refunds ?? 0)}</b><small>Transfers verified by staff</small></article><article><span>NET RECEIPTS</span><b>{amount(summary?.netRevenue ?? 0)}</b><small>Receipts less completed refunds</small></article><a href="/admin/refunds/"><span>PENDING REFUNDS</span><b>{overviewFinance.pendingRefunds}</b><small>Requests awaiting follow-up ↗</small></a></>; })()}</div><p className="admin-overview-finance-foot">Failed payment attempts: {overviewFinance.failedPayments} <span>·</span> Figures include verified payment and refund records.</p></section>}
      <div className="admin-module-grid">{adminModules.filter(([number]) => canOpen(...(modulePermissions[number] ?? []))).map(([number, title, description]) => {
        const routes: Record<string, [string, string]> = { "01": ["/admin/inventory/", "MANAGE INVENTORY"], "02": ["/admin/bookings/", "MANAGE RESERVATIONS"], "03": ["/admin/guests/", "MANAGE GUEST PROFILES"], "04": ["/admin/payments/", "CONFIGURE PAYMENT GATEWAYS"], "05": ["/admin/operations/", "MANAGE HOTEL OPERATIONS"], "06": ["/admin/staff/", "MANAGE STAFF & ACCESS"], "07": ["/admin/refunds/", "MANAGE REFUNDS"], "08": ["/admin/finance/", "VIEW FINANCIAL ANALYTICS"], "09": ["/admin/folios/", "VIEW GUEST BILLING RECORDS"], "10": ["/admin/service-sales/", "RECORD SERVICE BILLS"], "11": ["/admin/service-catalog/", "MANAGE SERVICE CATALOG & STOCK"], "12": ["/admin/expenses/", "RECORD & VIEW EXPENSES"], "13": ["/admin/settings/", "EDIT HOTEL PROFILE & SITE LINKS"] };
        const route = routes[number];
        const card = <article className="admin-module-card"><span className="admin-module-number">{number}</span><div><h2>{title}</h2><p>{description}</p></div><span className="admin-module-arrow">↗</span><small>{route?.[1] ?? "SETUP IN PROGRESS"}</small></article>;
        return route ? <a className="admin-module-link" href={route[0]} key={number}>{card}</a> : <Fragment key={number}>{card}</Fragment>;
      })}</div>
      <footer className="admin-dashboard-foot"><span>REGAL EMPIRE LUXURY HOTEL</span><span>{session.email}</span></footer>
    </section>
  </main>;
}


