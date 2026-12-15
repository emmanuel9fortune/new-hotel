import { FormEvent, useState } from "react";
import { siteConfig } from "./config";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-staff-access.css";

type SecurityUser = { firstName:string; lastName:string; email:string; isSuperAdministrator:boolean; roles:string[]; permissions:string[] };

export default function AdminSecurity({ user, onSignOut }: { user:SecurityUser; onSignOut:()=>void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setMessage("");
    if (newPassword.length < 12) return setError("Choose a password with at least 12 characters.");
    if (newPassword !== confirmation) return setError("The new passwords do not match.");
    setBusy(true);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/auth/change-password`, { method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify({currentPassword,newPassword}) });
      const result = await response.json() as {message?:string;error?:string};
      if (!response.ok) throw new Error(result.error ?? "The password could not be changed.");
      setCurrentPassword(""); setNewPassword(""); setConfirmation(""); setMessage(result.message ?? "Password updated.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The password could not be changed."); }
    finally { setBusy(false); }
  }

  return <main className="admin-shell admin-access-shell">
    <header className="admin-topbar"><a href="/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0,1)}{user.lastName.slice(0,1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_"," ").toUpperCase()}</small></span><button onClick={onSignOut}>Sign out ↗</button></div></header>
    <AdminMenuBar user={user} />
    <section className="admin-access-page"><p className="admin-eyebrow">YOUR ACCOUNT · PASSWORD &amp; SECURITY</p><div className="admin-access-heading"><div><h1>Account security</h1><p>Change the password for your staff account. Passwords are stored securely as hashes and can’t be viewed by hotel staff.</p></div></div>
      <section className="admin-access-panel admin-security-panel"><div className="admin-access-panel-head"><div><h2>Change password</h2><p>{user.email}</p></div><span className="admin-security-mark" aria-hidden="true">⌑</span></div>
        <form className="admin-security-form" onSubmit={(event)=>void submit(event)}><label data-tour="security-current">CURRENT PASSWORD<input type={showPasswords?"text":"password"} autoComplete="current-password" value={currentPassword} onChange={(event)=>setCurrentPassword(event.target.value)} required maxLength={128}/></label><label data-tour="security-new">NEW PASSWORD<input type={showPasswords?"text":"password"} autoComplete="new-password" value={newPassword} onChange={(event)=>setNewPassword(event.target.value)} required minLength={12} maxLength={128}/><small>Use at least 12 characters. Choose one you don’t use for another account.</small></label><label>CONFIRM NEW PASSWORD<input type={showPasswords?"text":"password"} autoComplete="new-password" value={confirmation} onChange={(event)=>setConfirmation(event.target.value)} required minLength={12} maxLength={128}/></label><label className="admin-security-show"><input type="checkbox" checked={showPasswords} onChange={(event)=>setShowPasswords(event.target.checked)}/> Show passwords while I type</label>{error&&<p className="admin-access-alert" role="alert">{error}</p>}{message&&<p className="admin-access-notice" role="status">{message}</p>}<button className="admin-access-primary" data-tour="security-submit" type="submit" disabled={busy}>{busy?"UPDATING…":"UPDATE PASSWORD"}<span>↗</span></button></form>
      </section><p className="admin-security-note">Changing your password signs out your other active staff sessions. Your current session stays open.</p><footer className="admin-dashboard-foot"><span>REGAL EMPIRE LUXURY HOTEL</span><span>{user.email}</span></footer>
    </section>
  </main>;
}
