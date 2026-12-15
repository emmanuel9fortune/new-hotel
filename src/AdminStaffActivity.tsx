import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-staff-activity.css";

type StaffUser = { firstName: string | null; lastName: string | null; email: string; department: string | null };
type ActiveSession = StaffUser & { sessionId: string; userId: string; accountStatus: string; signedInAt: string; expiresAt: string; ipAddress: string | null; userAgent: string | null };
type ActivityEvent = StaffUser & { id: string; action: string; createdAt: string; ipAddress: string | null; userAgent: string | null };
type ActivityData = { activeSessions: ActiveSession[]; events: ActivityEvent[]; staff: Array<StaffUser & { id: string }>; error?: string };
type User = { firstName: string; lastName: string; email: string; isSuperAdministrator: boolean; permissions: string[] };
const dateTime = (value: string) => new Date(value).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const person = (row: StaffUser) => [row.firstName, row.lastName].filter(Boolean).join(" ") || "Staff account";
const dateKey = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
const initialEndDate = dateKey(new Date());
const initialStartDate = (() => { const date = new Date(`${initialEndDate}T12:00:00+01:00`); date.setDate(date.getDate() - 29); return dateKey(date); })();

export default function AdminStaffActivity({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [data, setData] = useState<ActivityData>({ activeSessions: [], events: [], staff: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [staffFilter, setStaffFilter] = useState("");
  const [eventFilter, setEventFilter] = useState("all");
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  async function load() {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ event: eventFilter, startDate, endDate });
      if (staffFilter) params.set("staffId", staffFilter);
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/access/staff-activity?${params}`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as ActivityData;
      if (!response.ok) throw new Error(result.error ?? "Staff activity could not be loaded.");
      setData({ activeSessions: result.activeSessions ?? [], events: result.events ?? [], staff: result.staff ?? [] });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Staff activity could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [staffFilter, eventFilter, startDate, endDate]);
  const match = (row: StaffUser) => `${person(row)} ${row.email} ${row.department ?? ""}`.toLowerCase().includes(query.trim().toLowerCase());
  const sessions = useMemo(() => data.activeSessions.filter(match), [data.activeSessions, query]);
  const events = useMemo(() => data.events.filter(match), [data.events, query]);
  const loginCount = data.events.filter((event) => event.action.endsWith("login.succeeded")).length;
  const logoutCount = data.events.filter((event) => event.action.endsWith("logout.succeeded")).length;

  return <main className="admin-shell"><header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt=""/><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName[0]}{user.lastName[0]}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>STAFF ACTIVITY</small></span><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header><AdminMenuBar user={user}/>
    <section className="staff-activity-page"><a className="inventory-back-link" href="/admin/staff/">← STAFF ACCESS</a><header className="staff-activity-hero"><div><p className="admin-eyebrow">TEAM SECURITY · SESSION MONITOR</p><h1>Staff sign-in activity</h1><p>See who is currently signed in and review recent staff sign-ins and sign-outs.</p></div><button type="button" onClick={() => void load()} disabled={loading}>{loading ? "REFRESHING…" : "↻ REFRESH"}</button></header>
      {error && <div className="staff-activity-alert" role="alert">{error}<button type="button" onClick={() => void load()}>RETRY</button></div>}
      <div className="staff-activity-stats" data-tour="staff-activity-stats"><article><span>ACTIVE SESSIONS</span><strong>{loading ? "—" : data.activeSessions.length}</strong><small>Currently signed in</small></article><article><span>STAFF SIGN-INS TODAY</span><strong>{loading ? "—" : loginCount}</strong><small>In the selected filters</small></article><article><span>STAFF SIGN-OUTS TODAY</span><strong>{loading ? "—" : logoutCount}</strong><small>In the selected filters</small></article></div>
      <div className="staff-activity-toolbar" data-tour="staff-activity-filters"><label>SEARCH STAFF<input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, email or department"/></label><label>STAFF MEMBER<select value={staffFilter} onChange={event=>setStaffFilter(event.target.value)}><option value="">All staff</option>{data.staff.map(row=><option key={row.id} value={row.id}>{person(row)} · {row.email}</option>)}</select></label><label>EVENT TYPE<select value={eventFilter} onChange={event=>setEventFilter(event.target.value)}><option value="all">Sign-ins &amp; sign-outs</option><option value="login">Sign-ins only</option><option value="logout">Sign-outs only</option></select></label><label>FROM<input type="date" value={startDate} max={endDate||undefined} onChange={event=>setStartDate(event.target.value)}/></label><label>TO<input type="date" value={endDate} min={startDate||undefined} onChange={event=>setEndDate(event.target.value)}/></label><span>Times are shown in Africa/Lagos. Up to 500 matching events are shown.</span></div>
      <section className="staff-activity-card" data-tour="staff-activity-sessions"><div className="staff-activity-card-head"><div><p className="admin-eyebrow">LIVE VIEW</p><h2>Active staff sessions</h2></div><span>{sessions.length} ACTIVE</span></div>{loading ? <div className="staff-activity-empty">Loading active sessions…</div> : sessions.length ? <div className="staff-activity-table-wrap"><table><thead><tr><th>STAFF MEMBER</th><th>SIGNED IN</th><th>SESSION EXPIRES</th><th>IP ADDRESS</th><th>DEVICE / BROWSER</th></tr></thead><tbody>{sessions.map((row) => <tr key={row.sessionId}><td><b>{person(row)}</b><small>{row.email} · {row.department ?? "No department"}</small></td><td>{dateTime(row.signedInAt)}</td><td>{dateTime(row.expiresAt)}</td><td>{row.ipAddress ?? "Unavailable"}</td><td title={row.userAgent ?? "Unavailable"}>{row.userAgent ?? "Unavailable"}</td></tr>)}</tbody></table></div> : <div className="staff-activity-empty">No active sessions match this search.</div>}</section>
      <section className="staff-activity-card" data-tour="staff-activity-history"><div className="staff-activity-card-head"><div><p className="admin-eyebrow">RECENT EVENTS</p><h2>Sign-ins and sign-outs</h2></div><span>{events.length} MATCHING EVENTS</span></div>{loading ? <div className="staff-activity-empty">Loading access history…</div> : events.length ? <div className="staff-activity-table-wrap"><table><thead><tr><th>TIME</th><th>STAFF MEMBER</th><th>EVENT</th><th>IP ADDRESS</th><th>DEVICE / BROWSER</th></tr></thead><tbody>{events.map((row) => { const login = row.action.endsWith("login.succeeded"); return <tr key={row.id}><td>{dateTime(row.createdAt)}</td><td><b>{person(row)}</b><small>{row.email} · {row.department ?? "No department"}</small></td><td><span className={`staff-access-event ${login ? "login" : "logout"}`}>{login ? "SIGNED IN" : "SIGNED OUT"}</span></td><td>{row.ipAddress ?? "Unavailable"}</td><td title={row.userAgent ?? "Unavailable"}>{row.userAgent ?? "Unavailable"}</td></tr>; })}</tbody></table></div> : <div className="staff-activity-empty">No sign-in events match this search.</div>}</section>
      <footer className="finance-foot"><span>REGAL EMPIRE · STAFF ACTIVITY</span><span>Signed in as {user.email}</span></footer>
    </section></main>;
}

