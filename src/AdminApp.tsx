import { FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import AdminInventory from "./AdminInventory";
import AdminReservations from "./AdminReservations";
import AdminPaymentGateways from "./AdminPaymentGateways";
import "./admin.css";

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

const adminModules = [
  ["01", "Room inventory", "Physical rooms, room types, pricing and daily availability"],
  ["02", "Reservations", "Booking requests, confirmation, check-in and check-out"],
  ["03", "Guests", "Guest profiles, stay history and contact details"],
  ["04", "Payments", "Gateway settings, transactions and refund records"],
  ["05", "Hotel operations", "Housekeeping tasks, maintenance and staff access"],
  ["06", "Site settings", "Hotel profile, media and public site information"],
];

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

  if (window.location.pathname.startsWith("/admin/inventory")) {
    return <AdminInventory user={session} onSignOut={() => void signOut()} signingOut={busy} />;
  }
  if (window.location.pathname.startsWith("/admin/bookings")) return <AdminReservations user={session} onSignOut={() => void signOut()} />;
  if (window.location.pathname.startsWith("/admin/payments")) return <AdminPaymentGateways user={session} onSignOut={() => void signOut()} />;

  return <main className="admin-shell">
    <header className="admin-topbar">
      <a href="/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a>
      <div className="admin-top-user"><span className="admin-user-avatar">{session.firstName.slice(0, 1)}{session.lastName.slice(0, 1)}</span><span className="admin-user-name">{session.firstName} {session.lastName}<small>{session.isSuperAdministrator ? "SUPER ADMINISTRATOR" : session.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><button type="button" onClick={() => void signOut()} disabled={busy}>Sign out ↗</button></div>
    </header>
    <section className="admin-dashboard">
      <p className="admin-eyebrow">HOTEL MANAGEMENT · AUCHI, EDO STATE</p>
      <div className="admin-dashboard-heading"><div><h1>Good day, {session.firstName}.</h1><p>Your secure staff portal is ready. Choose an operational area to continue.</p></div><span className="admin-secure-badge"><i /> ACCOUNT SECURE</span></div>
      <div className="admin-module-grid">{adminModules.map(([number, title, description]) => number === "01" || number === "02" || number === "04" ? <a className="admin-module-link" href={number === "01" ? "/admin/inventory/" : number === "02" ? "/admin/bookings/" : "/admin/payments/"} key={number}><article className="admin-module-card"><span className="admin-module-number">{number}</span><div><h2>{title}</h2><p>{description}</p></div><span className="admin-module-arrow">↗</span><small>{number === "01" ? "MANAGE INVENTORY" : number === "02" ? "MANAGE RESERVATIONS" : "CONFIGURE PAYMENT GATEWAYS"}</small></article></a> : <article className="admin-module-card" key={number}><span className="admin-module-number">{number}</span><div><h2>{title}</h2><p>{description}</p></div><span className="admin-module-arrow">↗</span><small>SETUP IN PROGRESS</small></article>)}</div>
      <footer className="admin-dashboard-foot"><span>REGAL EMPIRE LUXURY HOTEL</span><span>{session.email}</span></footer>
    </section>
  </main>;
}
