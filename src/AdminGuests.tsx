import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-guests.css";

type GuestRoom = { roomNumber: string; allocationStatus: string; operationalStatus: string; housekeepingStatus: string; roomStatus: string };
type GuestStay = { id: string; bookingReference: string; guestName: string; checkIn: string; checkOut: string; status: string; source: string; roomTypeName: string; createdAt: string; rooms: GuestRoom[] };
type Guest = { id: string; firstName: string; lastName: string; email: string | null; phone: string | null; createdAt: string; stays: GuestStay[] };

const dateLabel = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });
const isActualStay = (stay: GuestStay) => ["confirmed", "checked_in", "checked_out"].includes(stay.status);

export default function AdminGuests({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [guests, setGuests] = useState<Guest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Guest | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${siteConfig.apiBaseUrl}/admin/guests`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { guests?: Guest[]; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Guest records could not be loaded.");
        if (active) setGuests(result.guests ?? []);
      })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Guest records could not be loaded."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return guests.filter((guest) => !query || [guest.firstName, guest.lastName, guest.email ?? "", guest.phone ?? "", ...guest.stays.map((stay) => stay.bookingReference)].some((value) => value.toLowerCase().includes(query)));
  }, [guests, search]);
  const guestsWithStays = guests.filter((guest) => guest.stays.some(isActualStay)).length;
  const totalStays = guests.reduce((sum, guest) => sum + guest.stays.filter(isActualStay).length, 0);

  return <main className="admin-shell">
    <header className="admin-topbar">
      <a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a>
      <div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><a href="/admin/">Dashboard</a><button type="button" onClick={onSignOut}>Sign out ↗</button></div>
    </header>
    <AdminMenuBar user={user} />
    <section className="guests-page">
      <a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a>
      <div className="guests-heading"><div><p className="admin-eyebrow">HOTEL OPERATIONS · GUEST RELATIONS</p><h1>Guest management</h1><p>Guest profiles, contact details, and a complete history of recorded stays.</p></div><a className="inventory-secondary-button" href="/admin/bookings/">VIEW RESERVATIONS ↗</a></div>
      <div className="guests-stats"><article><span>GUEST PROFILES</span><b>{guests.length}</b></article><article><span>WITH A RECORDED STAY</span><b>{guestsWithStays}</b></article><article><span>LINKED RESERVATIONS</span><b>{totalStays}</b></article></div>
      {error && <div className="guests-alert" role="alert">{error}<button type="button" onClick={() => window.location.reload()}>RETRY</button></div>}
      <section className="guests-list-card" data-tour="guest-list"><div className="guests-list-heading"><div><p className="admin-eyebrow">GUEST DIRECTORY</p><h2>Guest profiles</h2></div><label className="guests-search" data-tour="guest-search"><span>⌕</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email, phone or booking" aria-label="Search guests" /></label></div>
        {loading ? <div className="guests-empty"><span className="admin-spinner" />Loading guest records…</div> : filtered.length ? <div className="guests-table-wrap"><table className="guests-table"><thead><tr><th>GUEST</th><th>CONTACT</th><th>STAYS</th><th>MOST RECENT ROOM</th><th></th></tr></thead><tbody>{filtered.map((guest) => {
          const latest = guest.stays[0];
          const name = `${guest.firstName} ${guest.lastName}`.trim();
          return <tr key={guest.id} onClick={() => setSelected(guest)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(guest); } }}>
            <td><div className="guest-identity"><span>{guest.firstName.slice(0, 1)}{guest.lastName.slice(0, 1)}</span><div><b>{name}</b><small>Guest since {dateLabel(guest.createdAt)}</small></div></div></td>
            <td><div className="guest-contact">{guest.email ? <a href={`mailto:${guest.email}`} onClick={(event) => event.stopPropagation()}>{guest.email}</a> : <span className="guest-muted">No email on file</span>}{guest.phone ? <a href={`tel:${guest.phone}`} onClick={(event) => event.stopPropagation()}>{guest.phone}</a> : <span className="guest-muted">No phone on file</span>}</div></td>
            <td><strong>{guest.stays.filter(isActualStay).length}</strong></td><td>{latest ? <div className="guest-last-stay"><b>{latest.roomTypeName}{latest.rooms.length ? ` · ${latest.rooms.map((room) => room.roomNumber).join(", ")}` : " · Not assigned"}</b>{latest.rooms.map((room) => <span key={room.roomNumber} className={`guest-room-status guest-room-${room.roomStatus}`}>{room.roomStatus.replaceAll("_", " ")}</span>)}<small>{dateLabel(latest.checkIn)} – {dateLabel(latest.checkOut)}</small></div> : <span className="guest-muted">No stay history</span>}</td><td><button type="button" className="guest-open-button" onClick={(event) => { event.stopPropagation(); setSelected(guest); }}>VIEW PROFILE ↗</button></td>
          </tr>;
        })}</tbody></table></div> : <div className="guests-empty"><span>◈</span><h3>{guests.length ? "No guests match this search" : "No guest profiles yet"}</h3><p>{guests.length ? "Try another name, email, phone number, or booking reference." : "Guest profiles are created when a reservation is made on the website or by hotel staff."}</p></div>}
      </section>
      <footer className="guests-foot"><span>REGAL EMPIRE · GUEST RELATIONS</span><span>Signed in as {user.email}</span></footer>
    </section>
    {selected && <div className="guest-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className="guest-profile-modal" role="dialog" aria-modal="true" aria-labelledby="guest-profile-title"><button type="button" className="guest-modal-close" onClick={() => setSelected(null)} aria-label="Close guest profile">×</button><p className="admin-eyebrow">GUEST PROFILE</p><h2 id="guest-profile-title">{selected.firstName} {selected.lastName}</h2><p className="guest-member-since">Guest since {dateLabel(selected.createdAt)}</p><div className="guest-profile-contact"><div><small>EMAIL ADDRESS</small>{selected.email ? <a href={`mailto:${selected.email}`}>{selected.email}</a> : <span>Not provided</span>}</div><div><small>PHONE NUMBER</small>{selected.phone ? <a href={`tel:${selected.phone}`}>{selected.phone}</a> : <span>Not provided</span>}</div></div><div className="guest-stay-heading"><div><p className="admin-eyebrow">BOOKING RECORD</p><h3>Stay history</h3></div><span>{selected.stays.filter(isActualStay).length} actual {selected.stays.filter(isActualStay).length === 1 ? "stay" : "stays"}</span></div>{selected.stays.length ? <div className="guest-stay-list">{selected.stays.map((stay) => <article key={stay.id}><div className="guest-stay-top"><b>{stay.roomTypeName}{stay.rooms.length ? ` · Room ${stay.rooms.map((room) => room.roomNumber).join(", ")}` : " · Room not assigned"}</b><span className={`guest-status guest-status-${stay.status}`}>{stay.status.replaceAll("_", " ")}</span></div><p>{dateLabel(stay.checkIn)} – {dateLabel(stay.checkOut)}</p>{stay.rooms.length > 0 && <div className="guest-room-status-list">{stay.rooms.map((room) => <div key={room.roomNumber}><span>ROOM {room.roomNumber}</span><span className={`guest-room-status guest-room-${room.roomStatus}`}>{room.roomStatus.replaceAll("_", " ")}</span><small>Housekeeping: {room.housekeepingStatus.replaceAll("_", " ")}</small></div>)}</div>}<div className="guest-stay-reference"><span>Ref. {stay.bookingReference}</span><a href="/admin/bookings/">OPEN RESERVATIONS ↗</a></div></article>)}</div> : <div className="guest-no-stays">No reservations are linked to this profile yet.</div>}</section></div>}
  </main>;
}
