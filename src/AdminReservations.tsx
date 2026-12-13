import { FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import "./admin-reservations.css";

type RoomType = { id: string; name: string; priceNaira: number; maxGuests: number };
type Reservation = {
  id: string; bookingReference: string; roomTypeId: string; roomTypeName: string; guestName: string; email: string; phone: string;
  checkIn: string; checkOut: string; roomCount: number; adultCount: number; childCount: number; source: string; status: string;
  roomNumbers: string[]; financial: { grandTotal: string; currencyCode: string } | null;
};
const dateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const tomorrow = () => { const date = new Date(); date.setDate(date.getDate() + 1); return dateValue(date); };
const money = (value: string | number) => `₦${Number(value).toLocaleString("en-NG")}`;

export default function AdminReservations({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({ guestName: "", email: "", phone: "", roomId: "", checkIn: dateValue(new Date()), checkOut: tomorrow(), adults: "1", children: "0", source: "walk_in" });

  async function loadData() {
    setLoading(true);
    try {
      const [reservationResponse, roomResponse] = await Promise.all([
        fetch(`${siteConfig.apiBaseUrl}/admin/bookings`, { credentials: "same-origin", cache: "no-store" }),
        fetch(`${siteConfig.apiBaseUrl}/rooms`, { credentials: "same-origin", cache: "no-store" }),
      ]);
      const reservationData = await reservationResponse.json() as { bookings?: Reservation[]; error?: string };
      const roomData = await roomResponse.json() as RoomType[] | { error?: string };
      if (!reservationResponse.ok) throw new Error(reservationData.error ?? "Reservations could not be loaded.");
      setReservations(reservationData.bookings ?? []);
      if (Array.isArray(roomData)) {
        setRoomTypes(roomData);
        setForm((current) => current.roomId ? current : { ...current, roomId: roomData[0]?.id ?? "" });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reservations could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadData(); }, []);

  async function createReservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const selectedRoom = roomTypes.find((room) => room.id === form.roomId);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/bookings`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, roomName: selectedRoom?.name, guests: Number(form.adults) + Number(form.children), roomCount: 1 }),
      });
      const result = await response.json() as { message?: string; error?: string; bookingReference?: string };
      if (!response.ok) throw new Error(result.error ?? "Reservation could not be created.");
      setMessage(result.message ?? `Reservation ${result.bookingReference} confirmed and room assigned.`);
      setForm((current) => ({ ...current, guestName: "", email: "", phone: "" }));
      await loadData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reservation could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function updateStay(id: string, action: "check-in" | "check-out") {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/bookings/${id}/${action}`, { method: "POST", credentials: "same-origin" });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Reservation status could not be updated.");
      setMessage(action === "check-in" ? "Guest checked in. The assigned room is now occupied." : "Guest checked out. The room is available and housekeeping has been notified.");
      await loadData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reservation status could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="admin-shell">
    <header className="admin-topbar">
      <a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a>
      <div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><a href="/admin/">Dashboard</a><button type="button" onClick={onSignOut}>Sign out ↗</button></div>
    </header>
    <section className="reservations-page">
      <a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a>
      <div className="reservations-heading"><div><p className="admin-eyebrow">HOTEL OPERATIONS · FRONT DESK</p><h1>Reservations</h1><p>Confirm stays, assign rooms, and update occupancy as guests arrive and depart.</p></div><a className="inventory-secondary-button" href="/admin/inventory/">ROOM INVENTORY ↗</a></div>
      {message && <div className="reservations-message" role="status">{message}<button type="button" onClick={() => setMessage("")} aria-label="Dismiss">×</button></div>}
      <div className="reservations-layout">
        <section className="reservation-create-card"><p className="admin-eyebrow">NEW FRONT-DESK BOOKING</p><h2>Reserve and assign a room</h2><p className="reservation-card-intro">A successful reservation is confirmed immediately and an available physical room is assigned.</p>
          <form className="reservation-form" onSubmit={createReservation}>
            <label>GUEST FULL NAME<input value={form.guestName} onChange={(event) => setForm({ ...form, guestName: event.target.value })} autoComplete="name" required maxLength={160} /></label>
            <div className="reservation-form-pair"><label>EMAIL ADDRESS<input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} type="email" autoComplete="email" required maxLength={254} /></label><label>PHONE NUMBER<input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} type="tel" autoComplete="tel" required maxLength={32} /></label></div>
            <label>ROOM TYPE<select value={form.roomId} onChange={(event) => setForm({ ...form, roomId: event.target.value })} required>{roomTypes.map((room) => <option key={room.id} value={room.id}>{room.name} · {money(room.priceNaira)} / night · up to {room.maxGuests} guests</option>)}</select></label>
            <div className="reservation-form-pair"><label>CHECK IN<input type="date" value={form.checkIn} min={dateValue(new Date())} onChange={(event) => setForm({ ...form, checkIn: event.target.value, ...(event.target.value >= form.checkOut ? { checkOut: (() => { const date = new Date(`${event.target.value}T00:00:00`); date.setDate(date.getDate() + 1); return dateValue(date); })() } : {}) })} required /></label><label>CHECK OUT<input type="date" value={form.checkOut} min={(() => { const date = new Date(`${form.checkIn}T00:00:00`); date.setDate(date.getDate() + 1); return dateValue(date); })()} onChange={(event) => setForm({ ...form, checkOut: event.target.value })} required /></label></div>
            <div className="reservation-form-pair"><label>ADULTS<input type="number" min="1" max="10" value={form.adults} onChange={(event) => setForm({ ...form, adults: event.target.value })} required /></label><label>CHILDREN<input type="number" min="0" max="10" value={form.children} onChange={(event) => setForm({ ...form, children: event.target.value })} required /></label></div>
            <label>BOOKING SOURCE<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option value="walk_in">Walk in</option><option value="phone">Phone</option><option value="staff">Staff assisted</option></select></label>
            <button className="inventory-primary-button" type="submit" disabled={busy || !roomTypes.length}>{busy ? "SAVING RESERVATION…" : "CONFIRM RESERVATION & ASSIGN ROOM"}</button>
          </form>
        </section>
        <section className="reservation-list-card"><div className="reservation-list-heading"><div><p className="admin-eyebrow">LIVE BOOKING REGISTER</p><h2>Recent reservations</h2></div><button type="button" onClick={() => void loadData()} disabled={loading}>↻ Refresh</button></div>
          {loading ? <div className="inventory-empty"><h3>Loading reservations…</h3></div> : reservations.length ? <div className="reservation-table-scroll"><table className="reservation-table"><thead><tr><th>REFERENCE / GUEST</th><th>ROOM &amp; STAY</th><th>STATUS</th><th>TOTAL</th><th /></tr></thead><tbody>{reservations.map((booking) => <tr key={booking.id}><td><b>{booking.bookingReference}</b><span>{booking.guestName}</span><small>{booking.email} · {booking.phone}</small></td><td><b>{booking.roomTypeName}{booking.roomNumbers.length ? ` · Room ${booking.roomNumbers.join(", ")}` : ""}</b><span>{booking.checkIn} → {booking.checkOut}</span><small>{booking.adultCount} adults · {booking.childCount} children · {booking.source.replaceAll("_", " ")}</small></td><td><span className={`reservation-status reservation-${booking.status}`}>{booking.status.replaceAll("_", " ")}</span></td><td><b>{booking.financial ? money(booking.financial.grandTotal) : "—"}</b></td><td>{booking.status === "confirmed" && <button className="reservation-action" type="button" onClick={() => void updateStay(booking.id, "check-in")} disabled={busy}>CHECK IN</button>}{booking.status === "checked_in" && <button className="reservation-action" type="button" onClick={() => void updateStay(booking.id, "check-out")} disabled={busy}>CHECK OUT</button>}</td></tr>)}</tbody></table></div> : <div className="inventory-empty"><span>⌂</span><h3>No reservations yet</h3><p>New website and front-desk reservations appear here as soon as the platform confirms them.</p></div>}
        </section>
      </div>
      <footer className="reservations-foot"><span>REGALEMPIRE · FRONT DESK</span><span>Signed in as {user.email}</span></footer>
    </section>
  </main>;
}
