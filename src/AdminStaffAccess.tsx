import { FormEvent, useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import AdminMenuBar from "./AdminMenuBar";
import GuideCenter from "./GuideCenter";
import "./admin-staff-access.css";

type Role = { id: string; name: string; code: string; description: string; permissions: string[] };
type Permission = { id: string; permissionKey: string; description: string };
type Member = { id: string; userId: string; firstName: string; lastName: string; email: string; employeeNumber: string | null; jobTitle: string | null; department: string | null; employmentStatus: string; accountStatus: string; lastLoginAt: string | null; createdAt: string; isSuperAdministrator: boolean; isDeleted: boolean; roles: Array<{id:string;name:string;code:string}>; permissions: string[] };
type AccessData = { staff: Member[]; roles: Role[]; permissions: Permission[]; canManageRoles: boolean; error?: string };
type InviteData = { message?: string; inviteUrl?: string; expiresAt?: string; error?: string };

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`${siteConfig.apiBaseUrl}${path}`, { credentials: "same-origin", cache: "no-store", ...init, headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The request could not be completed.");
  return data;
}

export function AdminInviteAccept() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setMessage("");
    if (password.length < 12) return setMessage("Use at least 12 characters for your password.");
    if (password !== confirm) return setMessage("The passwords do not match.");
    setBusy(true);
    try { const result = await request("/auth/accept-invite", { method: "POST", body: JSON.stringify({ token, password }) }); setMessage(String(result.message ?? "Your account is ready.")); setDone(true); }
    catch (error) { setMessage(error instanceof Error ? error.message : "The invitation could not be accepted."); }
    finally { setBusy(false); }
  }
  return <main className="admin-invite-page"><form className="admin-invite-card" onSubmit={(event) => void submit(event)}>
    <a className="admin-invite-brand" href="/">REGAL EMPIRE <small>STAFF PORTAL</small></a>
    <p className="admin-eyebrow">STAFF INVITATION</p><h1>{done ? "You’re ready." : "Set up your account."}</h1>
    <p className="admin-invite-intro">Create a secure password to activate your hotel staff account.</p>
    {!done && <><label htmlFor="invite-password">PASSWORD</label><div className="admin-invite-password" data-tour="invite-password"><input id="invite-password" type={show ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} required /><button type="button" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button></div><label htmlFor="invite-confirm">CONFIRM PASSWORD</label><input id="invite-confirm" data-tour="invite-confirm" type={show ? "text" : "password"} autoComplete="new-password" maxLength={128} value={confirm} onChange={(e) => setConfirm(e.target.value)} required /><button className="admin-access-primary" data-tour="invite-submit" type="submit" disabled={busy || !token}>{busy ? "SAVING…" : "ACTIVATE ACCOUNT"}<span>↗</span></button></>}
    {message && <p className={`admin-access-message${done ? " is-success" : ""}`} role="status">{message}</p>}
    {done && <a className="admin-access-primary admin-invite-signin" data-tour="invite-signin" href="/admin/">GO TO STAFF SIGN IN <span>↗</span></a>}
  </form><GuideCenter audience="staff" /></main>;
}

export function AdminPasswordRecovery() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get("token") ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => { if (token) window.history.replaceState({}, "", "/admin/reset-password"); }, [token]);
  async function submit(event: FormEvent) {
    event.preventDefault(); setMessage("");
    if (password.length < 12) return setMessage("Use at least 12 characters for your password.");
    if (password !== confirm) return setMessage("The passwords do not match.");
    setBusy(true);
    try {
      const result = await request("/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) });
      setMessage(String(result.message ?? "Password reset complete.")); setDone(true);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Password recovery could not be completed."); }
    finally { setBusy(false); }
  }
  return <main className="admin-invite-page"><form className="admin-invite-card" onSubmit={(event) => void submit(event)}>
    <a className="admin-invite-brand" href="/">REGAL EMPIRE <small>STAFF PORTAL</small></a>
    <p className="admin-eyebrow">SUPER ADMIN RECOVERY</p><h1>{done ? "Password updated." : "Set a new password."}</h1>
    <p className="admin-invite-intro">{done ? "Your active sessions have been signed out. Return to staff sign in and use the new password." : "Choose a new password for your Super Admin account. This one-time link can only be used once."}</p>
    {!done && <><label htmlFor="recovery-password">NEW PASSWORD</label><div className="admin-invite-password"><input id="recovery-password" type={show ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required /><button type="button" onClick={() => setShow((value) => !value)}>{show ? "Hide" : "Show"}</button></div><label htmlFor="recovery-confirm">CONFIRM NEW PASSWORD</label><input id="recovery-confirm" type={show ? "text" : "password"} autoComplete="new-password" maxLength={128} value={confirm} onChange={(event) => setConfirm(event.target.value)} required /><button className="admin-access-primary" type="submit" disabled={busy || !token}>{busy ? "UPDATING…" : "RESET PASSWORD"}<span>↗</span></button></>}
    {message && <p className={`admin-access-message${done ? " is-success" : ""}`} role="status">{message}</p>}
    {done && <a className="admin-access-primary admin-invite-signin" href="/admin/">GO TO STAFF SIGN IN <span>↗</span></a>}
    {!token && <p className="admin-access-message" role="alert">This recovery link is missing or invalid. Generate a new link from your local project.</p>}
  </form></main>;
}

export default function AdminStaffAccess({ user, onSignOut }: { user: { firstName:string; lastName:string; email:string; isSuperAdministrator:boolean; roles:string[]; permissions:string[] }; onSignOut:()=>void }) {
  const [data, setData] = useState<AccessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"staff"|"roles">("staff");
  const [editing, setEditing] = useState<Member | null>(null);
  const [creating, setCreating] = useState(false);
  const [roleEditing, setRoleEditing] = useState<Role | null | false>(false);
  const [invite, setInvite] = useState<InviteData | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError("");
    try { setData(await request("/admin/access") as AccessData); }
    catch (err) { setError(err instanceof Error ? err.message : "Staff access could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const filtered = useMemo(() => (data?.staff ?? []).filter((person) => `${person.firstName} ${person.lastName} ${person.email} ${person.roles.map((role) => role.name).join(" ")}`.toLowerCase().includes(query.toLowerCase())), [data, query]);

  async function perform(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); await load(); setNotice(success); }
    catch (err) { setError(err instanceof Error ? err.message : "The request could not be completed."); }
    finally { setBusy(false); }
  }
  async function saveStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const payload = { firstName: form.get("firstName"), lastName: form.get("lastName"), email: form.get("email"), jobTitle: form.get("jobTitle"), department: form.get("department"), employeeNumber: form.get("employeeNumber"), ...(!editing?.isSuperAdministrator ? { roleIds: form.getAll("roleIds") } : {}) };
    setBusy(true); setError("");
    try {
      if (creating) { const result = await request("/admin/access/staff", { method: "POST", body: JSON.stringify(payload) }) as InviteData; setInvite(result); }
      else if (editing) { await request(`/admin/access/staff/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) }); if (editing.isSuperAdministrator) { window.location.assign("/admin/"); return; } setNotice("Staff account updated."); }
      setCreating(false); setEditing(null); await load();
    } catch (err) { setError(err instanceof Error ? err.message : "Staff could not be saved."); }
    finally { setBusy(false); }
  }
  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); const payload = { name: form.get("name"), description: form.get("description"), permissionIds: form.getAll("permissionIds") };
    const path = typeof roleEditing === "object" && roleEditing ? `/admin/access/roles/${roleEditing.id}` : "/admin/access/roles";
    await perform(() => request(path, { method: typeof roleEditing === "object" && roleEditing ? "PATCH" : "POST", body: JSON.stringify(payload) }), "Role saved."); setRoleEditing(false);
  }
  async function copyInvite() { if (!invite?.inviteUrl) return; await navigator.clipboard.writeText(invite.inviteUrl); setCopied(true); }

  return <main className="admin-shell admin-access-shell">
    <header className="admin-topbar"><a href="/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0,1)}{user.lastName.slice(0,1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_"," ").toUpperCase()}</small></span><button onClick={onSignOut}>Sign out ↗</button></div></header>
    <AdminMenuBar user={user} />
    <section className="admin-access-page"><p className="admin-eyebrow">PEOPLE · SECURITY &amp; ACCESS</p><div className="admin-access-heading"><div><h1>Staff access</h1><p>Add staff, decide what each role can do, and manage account status.</p></div><a className="admin-access-primary admin-activity-link" href="/admin/staff-activity/">VIEW LOGIN ACTIVITY ↗</a><button type="button" className="admin-access-primary admin-access-add" data-tour="staff-add" onClick={() => { setEditing(null); setCreating(true); setError(""); }}>＋ ADD STAFF</button></div>
      <div className="admin-access-summary"><article><span>STAFF ACCOUNTS</span><b>{data?.staff.filter((x) => !x.isSuperAdministrator && !x.isDeleted).length ?? "—"}</b></article><article><span>ACTIVE</span><b>{data?.staff.filter((x) => x.accountStatus === "active" && !x.isSuperAdministrator && !x.isDeleted).length ?? "—"}</b></article><article><span>INVITED</span><b>{data?.staff.filter((x) => x.accountStatus === "invited" && !x.isDeleted).length ?? "—"}</b></article><article><span>AVAILABLE ROLES</span><b>{data?.roles.length ?? "—"}</b></article></div>
      {error && <div className="admin-access-alert" role="alert">{error}</div>}{notice && <div className="admin-access-notice" role="status">{notice}</div>}
      <div className="admin-access-tabs" role="tablist"><button role="tab" aria-selected={tab === "staff"} onClick={() => setTab("staff")}>Staff accounts <span>{data?.staff.length ?? 0}</span></button><button role="tab" aria-selected={tab === "roles"} onClick={() => setTab("roles")}>Roles &amp; permissions <span>{data?.roles.length ?? 0}</span></button></div>
      {loading ? <div className="admin-access-loading"><span className="admin-spinner"/>Loading staff access…</div> : tab === "staff" ? <section className="admin-access-panel"><div className="admin-access-panel-head"><div><h2>Hotel team</h2><p>Account access and assigned responsibilities.</p></div><input aria-label="Search staff" placeholder="Search staff or role…" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <div className="admin-staff-table-wrap" data-tour="staff-list"><table className="admin-staff-table"><thead><tr><th>STAFF MEMBER</th><th>ROLE</th><th>ACCOUNT</th><th>LAST SIGN IN</th><th>ACTIONS</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id}><td><div className="admin-staff-person"><span>{person.firstName.slice(0,1)}{person.lastName.slice(0,1)}</span><div><b>{person.firstName} {person.lastName}{person.isSuperAdministrator && <i>SUPER ADMIN</i>}</b><small>{person.isDeleted ? "Personal details removed" : `${person.email}${person.jobTitle ? ` · ${person.jobTitle}` : ""}`}</small></div></div></td><td><div className="admin-role-chips">{person.roles.length ? person.roles.map((role) => <span key={role.id}>{role.name}</span>) : <span className="muted">No role</span>}</div></td><td><span className={`admin-status-pill ${person.isDeleted ? "disabled" : person.accountStatus}`}>{person.isDeleted ? "removed" : person.accountStatus.replaceAll("_", " ")}</span></td><td>{person.lastLoginAt ? new Date(person.lastLoginAt).toLocaleDateString("en-GB", {day:"2-digit",month:"short",year:"numeric"}) : <span className="muted">Never</span>}</td><td><div className="admin-staff-actions">{person.accountStatus === "invited" && !person.isSuperAdministrator && !person.isDeleted && <button type="button" onClick={() => void perform(async () => setInvite(await request(`/admin/access/staff/${person.id}/invite`, {method:"POST"}) as InviteData), "Invitation link recreated.")}>Resend invite</button>}{!person.isDeleted && <button type="button" className="admin-edit-staff" onClick={() => { setEditing(person); setCreating(false); setError(""); }}>{person.isSuperAdministrator ? "Edit profile" : "MANAGE ACCESS"}</button>}</div></td></tr>)}{filtered.length === 0 && <tr><td colSpan={5} className="admin-access-empty">No staff accounts match this search.</td></tr>}</tbody></table></div>
      </section> : <section className="admin-access-panel"><div className="admin-access-panel-head"><div><h2>Roles &amp; permissions</h2><p>Roles bundle permissions that can be assigned to staff accounts.</p></div>{data?.canManageRoles && <button className="admin-access-secondary" onClick={() => setRoleEditing(null)}>＋ CREATE ROLE</button>}</div><div className="admin-billing-access-guide"><b>TO ENABLE GUEST BILLING FOR A STAFF MEMBER</b><span>Use <strong>EDIT PERMISSIONS</strong> on a role and select <code>folios.read</code> to view bills and <code>folios.manage</code> to add charges, discounts, and payments. Then open Staff accounts and use <strong>MANAGE ACCESS</strong> to assign that role. For one person only, create a dedicated role first.</span></div>{!data?.canManageRoles && <p className="admin-access-hint">Role definitions can only be changed by the super administrator.</p>}<div className="admin-role-grid">{data?.roles.map((role) => <article key={role.id}><div><span className="admin-role-code">{role.code}</span><h3>{role.name}</h3><p>{role.description || "No role description"}</p></div><div className="admin-role-perms">{role.permissions.map((key) => <span key={key} className={key.startsWith("folios.")?"admin-role-perm-folio":undefined}>{key}</span>)}{role.permissions.length === 0 && <span>No permissions assigned</span>}</div>{data.canManageRoles && <button type="button" className="admin-text-button" onClick={() => setRoleEditing(role)}>EDIT PERMISSIONS ↗</button>}</article>)}</div></section>}
      <footer className="admin-dashboard-foot"><span>REGAL EMPIRE LUXURY HOTEL</span><span>{user.email}</span></footer>
    </section>

    {(creating || editing) && <div className="admin-access-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setCreating(false); setEditing(null); } }}><form className="admin-access-modal" onSubmit={(event) => void saveStaff(event)}><button className="admin-access-close" type="button" onClick={() => {setCreating(false);setEditing(null);}} aria-label="Close">×</button><p className="admin-eyebrow">STAFF ACCOUNT</p><h2>{creating ? "Add a team member" : editing?.isSuperAdministrator ? "Edit your profile" : `Manage ${editing?.firstName ?? "staff"}`}</h2><p className="admin-access-modal-intro">{creating ? "An invitation link will be generated for the new staff member." : editing?.isSuperAdministrator ? "Update your contact and profile information. Super administrator access remains protected." : "Edit the staff member’s details and assigned platform access."}</p><div className="admin-access-form-grid"><label>FIRST NAME<input name="firstName" defaultValue={editing?.firstName ?? ""} required maxLength={100}/></label><label>LAST NAME<input name="lastName" defaultValue={editing?.lastName ?? ""} required maxLength={100}/></label><label className="wide">EMAIL ADDRESS<input name="email" type="email" defaultValue={editing?.email ?? ""} required maxLength={254}/>{editing && <small className="admin-access-field-hint">Changing the email signs out this staff member. They will sign in with the new address.</small>}</label><label>JOB TITLE<input name="jobTitle" defaultValue={editing?.jobTitle ?? ""} maxLength={100}/></label><label>DEPARTMENT<input name="department" defaultValue={editing?.department ?? ""} maxLength={80}/></label><label className="wide">EMPLOYEE NUMBER<input name="employeeNumber" defaultValue={editing?.employeeNumber ?? ""} maxLength={32}/></label></div>{!editing?.isSuperAdministrator && <fieldset className="admin-access-role-pick" data-tour="staff-roles"><legend>ACCESS ROLES</legend><p>Assign the role that grants this person their staff portal pages and actions. For guest billing, assign a role with <code>folios.read</code> and <code>folios.manage</code>.</p>{data?.roles.map((role) => <label key={role.id}><input type="checkbox" name="roleIds" value={role.id} defaultChecked={editing?.roles.some((current) => current.id === role.id)}/><span><b>{role.name}</b><small>{role.permissions.length} permissions · {role.description}{role.permissions.includes("folios.manage")?" · Includes guest billing management":""}</small></span></label>)}</fieldset>}<button className="admin-access-primary" data-tour="staff-create-submit" type="submit" disabled={busy}>{busy ? "SAVING…" : creating ? "CREATE STAFF & GET INVITE" : editing?.isSuperAdministrator ? "SAVE PROFILE" : "SAVE STAFF ACCESS"}<span>↗</span></button>
      {editing && !editing.isSuperAdministrator && <div className="admin-access-danger-zone"><b>ACCOUNT ACCESS</b>{editing.accountStatus === "active" ? <button type="button" disabled={busy} onClick={() => { if (confirm(`Deactivate ${editing.firstName} ${editing.lastName}? Their active sessions will end.`)) void perform(() => request(`/admin/access/staff/${editing.id}`, {method:"PATCH",body:JSON.stringify({accountStatus:"disabled"})}), "Account deactivated."); }}>DEACTIVATE ACCOUNT</button> : editing.accountStatus === "disabled" ? <button type="button" disabled={busy} onClick={() => void perform(() => request(`/admin/access/staff/${editing.id}`, {method:"PATCH",body:JSON.stringify({accountStatus:"active"})}), "Account activated.")}>REACTIVATE ACCOUNT</button> : <span>Invitation pending</span>}<button type="button" disabled={busy} onClick={() => {if (confirm(`Remove ${editing.firstName} ${editing.lastName}? Personal details will be anonymized and all access revoked. Historical bookings and audit records will be preserved.`)) void perform(() => request(`/admin/access/staff/${editing.id}`, {method:"DELETE"}), "Staff account removed and anonymized.").then(() => {setEditing(null);});}}>REMOVE &amp; ANONYMIZE ACCOUNT</button></div>}</form></div>}
    {roleEditing !== false && <div className="admin-access-overlay" role="presentation" onMouseDown={(event) => {if(event.target===event.currentTarget)setRoleEditing(false);}}><form className="admin-access-modal admin-role-modal" onSubmit={(event) => void saveRole(event)}><button className="admin-access-close" type="button" onClick={() => setRoleEditing(false)} aria-label="Close">×</button><p className="admin-eyebrow">ACCESS CONTROL</p><h2>{roleEditing ? "Edit role" : "Create role"}</h2><label>ROLE NAME<input name="name" defaultValue={typeof roleEditing === "object" && roleEditing ? roleEditing.name : ""} required maxLength={80}/></label><label>DESCRIPTION<textarea name="description" defaultValue={typeof roleEditing === "object" && roleEditing ? roleEditing.description : ""} maxLength={2000} rows={2}/></label><fieldset className="admin-access-role-pick"><legend>PERMISSIONS</legend>{data?.permissions.map((permission) => <label key={permission.id}><input type="checkbox" name="permissionIds" value={permission.id} defaultChecked={typeof roleEditing === "object" && roleEditing ? roleEditing.permissions.includes(permission.permissionKey) : false}/><span><b>{permission.permissionKey}</b><small>{permission.description}</small></span></label>)}</fieldset><button className="admin-access-primary" type="submit" disabled={busy}>{busy ? "SAVING…" : "SAVE ROLE"}<span>↗</span></button></form></div>}
    {invite && <div className="admin-access-overlay" role="presentation"><section className="admin-access-modal admin-invite-result"><button className="admin-access-close" type="button" onClick={() => {setInvite(null);setCopied(false);}} aria-label="Close">×</button><p className="admin-eyebrow">STAFF ACCOUNT SETUP</p><h2>Share this setup link.</h2><p className="admin-access-modal-intro">The staff member can use this one-time link to set a private password. It expires {invite.expiresAt ? new Date(invite.expiresAt).toLocaleString("en-GB") : "in 7 days"}. Share it securely.</p><div className="admin-invite-url" data-tour="staff-list">{invite.inviteUrl}</div><button type="button" className="admin-access-primary" data-tour="staff-invite-link" onClick={() => void copyInvite()}>{copied ? "COPIED TO CLIPBOARD" : "COPY INVITATION LINK"}<span>↗</span></button><p className="admin-access-hint">The password is created by the staff member and is never visible to administrators.</p></section></div>}
  </main>;
}
