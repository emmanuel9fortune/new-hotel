import { FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import { printBill } from "./printBill";
import "./admin-reservations.css";
import "./admin-frontdesk.css";

type RoomType = { id: string; name: string; priceNaira: number; maxGuests: number };
type PaymentSummary = { bookingId: string; providerCode: string | null; amount: string; currencyCode: string; method: string; status: string; receivedAt: string | null; createdAt: string };
type Reservation = {
  id: string; bookingReference: string; roomTypeId: string; roomTypeName: string; guestName: string; email: string; phone: string;
  checkIn: string; checkOut: string; roomCount: number; adultCount: number; childCount: number; source: string; status: string;
  roomNumbers: string[]; roomAllocations?: Array<{ roomId: string; roomNumber: string }>; financial: { grandTotal: string; currencyCode: string } | null; payment: PaymentSummary | null;
};
type RoomOption = { id: string; roomNumber: string; floor: string | null; operationalStatus: string; housekeepingStatus: string; assigned: boolean; available: boolean };
const dateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const tomorrow = () => { const date = new Date(); date.setDate(date.getDate() + 1); return dateValue(date); };
const money = (value: string | number) => `₦${Number(value).toLocaleString("en-NG")}`;
const canConfirmAfterPayment = (booking: Reservation) => booking.payment?.status === "successful" && booking.payment.bookingId === booking.id
  && booking.roomNumbers.length > 0 && ["expired", "pending_payment"].includes(booking.status);
const canCancelPaidReservation = (booking: Reservation) => booking.status === "confirmed" && booking.payment?.status === "successful" && booking.payment.bookingId === booking.id;

export default function AdminReservations({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [stayDateFilter, setStayDateFilter] = useState("");
  const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
  const [roomOptions, setRoomOptions] = useState<RoomOption[] | null>(null);
  const [roomSelection, setRoomSelection] = useState<string[]>([]);
  const [loadingRoomOptions, setLoadingRoomOptions] = useState(false);
  const [savingRoomAssignment, setSavingRoomAssignment] = useState(false);
  const [confirmationAction, setConfirmationAction] = useState<{ kind: "confirm" | "cancel"; booking: Reservation } | null>(null);
  const [form, setForm] = useState({ guestName: "", email: "", phone: "", roomId: "", checkIn: dateValue(new Date()), checkOut: tomorrow(), adults: "1", children: "0", source: "walk_in" });
  const filteredReservations = reservations.filter((booking) => {
    const query = search.trim().toLowerCase();
    const matchesQuery = !query || [booking.bookingReference, booking.guestName, booking.email, booking.phone, booking.roomTypeName, ...booking.roomNumbers].some((value) => value.toLowerCase().includes(query));
    return matchesQuery && (statusFilter === "all" || booking.status === statusFilter)
      && (!stayDateFilter || booking.checkIn <= stayDateFilter && booking.checkOut > stayDateFilter);
  });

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

  async function updateStay(id: string, action: "check-in" | "check-out" | "confirm" | "cancel"): Promise<boolean> {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/bookings/${id}/${action}`, { method: "POST", credentials: "same-origin" });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Reservation status could not be updated.");
      setMessage(result.message ?? (action === "check-in" ? "Guest checked in. The assigned room is now occupied." : action === "check-out" ? "Guest checked out. The room is available and housekeeping has been notified." : action === "confirm" ? "Reservation confirmed after payment and room availability were checked." : "Reservation cancelled. No refund was issued."));
      setSelectedReservation(null);
      await loadData();
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reservation status could not be updated.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function loadRoomOptions(booking: Reservation) {
    setLoadingRoomOptions(true);
    setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/bookings/${booking.id}/room-options`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as { rooms?: RoomOption[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Room options could not be loaded.");
      setRoomOptions(result.rooms ?? []);
      setRoomSelection(booking.roomAllocations?.map((room) => room.roomId) ?? []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Room options could not be loaded.");
    } finally {
      setLoadingRoomOptions(false);
    }
  }

  async function saveRoomAssignment(booking: Reservation) {
    setSavingRoomAssignment(true);
    setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/bookings/${booking.id}/rooms`, {
        method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomIds: roomSelection }),
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Room assignment could not be saved.");
      setMessage(result.message ?? "Room assignment saved.");
      setRoomOptions(null);
      setSelectedReservation(null);
      await loadData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Room assignment could not be saved.");
    } finally {
      setSavingRoomAssignment(false);
    }
  }

  return <main className="admin-shell">
    <header className="admin-topbar">
      <a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a>
      <div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><a href="/admin/">Dashboard</a><button type="button" onClick={onSignOut}>Sign out ↗</button></div>
    </header><AdminMenuBar user={user} />
    <section className="reservations-page">
      <a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a>
      <div className="reservations-heading"><div><p className="admin-eyebrow">HOTEL OPERATIONS · FRONT DESK</p><h1>Reservations</h1><p>Confirm stays, assign rooms, and update occupancy as guests arrive and depart.</p></div><a className="inventory-secondary-button" href="/admin/refunds/">REFUND MANAGEMENT ↗</a><a className="inventory-secondary-button" href="/admin/inventory/">ROOM INVENTORY ↗</a></div>
      {message && <div className="reservations-message" role="status">{message}<button type="button" onClick={() => setMessage("")} aria-label="Dismiss">×</button></div>}
      <div className="reservations-layout">
        <section className="reservation-create-card" data-tour="reservation-create"><p className="admin-eyebrow">NEW FRONT-DESK BOOKING</p><h2>Reserve and assign a room</h2><p className="reservation-card-intro">A successful reservation is confirmed immediately and an available physical room is assigned.</p>
          <form className="reservation-form" onSubmit={createReservation}>
            <label data-tour="reservation-guest">GUEST FULL NAME<input value={form.guestName} onChange={(event) => setForm({ ...form, guestName: event.target.value })} autoComplete="name" required maxLength={160} /></label>
            <div className="reservation-form-pair"><label>EMAIL ADDRESS<input value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} type="email" autoComplete="email" required maxLength={254} /></label><label>PHONE NUMBER<input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} type="tel" autoComplete="tel" required maxLength={32} /></label></div>
            <label data-tour="reservation-room">ROOM TYPE<select value={form.roomId} onChange={(event) => setForm({ ...form, roomId: event.target.value })} required>{roomTypes.map((room) => <option key={room.id} value={room.id}>{room.name} · {money(room.priceNaira)} / night · up to {room.maxGuests} guests</option>)}</select></label>
            <div className="reservation-form-pair" data-tour="reservation-dates"><label>CHECK IN<input type="date" value={form.checkIn} min={dateValue(new Date())} onChange={(event) => setForm({ ...form, checkIn: event.target.value, ...(event.target.value >= form.checkOut ? { checkOut: (() => { const date = new Date(`${event.target.value}T00:00:00`); date.setDate(date.getDate() + 1); return dateValue(date); })() } : {}) })} required /></label><label>CHECK OUT<input type="date" value={form.checkOut} min={(() => { const date = new Date(`${form.checkIn}T00:00:00`); date.setDate(date.getDate() + 1); return dateValue(date); })()} onChange={(event) => setForm({ ...form, checkOut: event.target.value })} required /></label></div>
            <div className="reservation-form-pair"><label>ADULTS<input type="number" min="1" max="10" value={form.adults} onChange={(event) => setForm({ ...form, adults: event.target.value })} required /></label><label>CHILDREN<input type="number" min="0" max="10" value={form.children} onChange={(event) => setForm({ ...form, children: event.target.value })} required /></label></div>
            <label>BOOKING SOURCE<select value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })}><option value="walk_in">Walk in</option><option value="phone">Phone</option><option value="staff">Staff assisted</option></select></label>
            <button className="inventory-primary-button" data-tour="reservation-submit" type="submit" disabled={busy || !roomTypes.length}>{busy ? "SAVING RESERVATION…" : "CONFIRM RESERVATION & ASSIGN ROOM"}</button>
          </form>
        </section>
        <section className="reservation-list-card" data-tour="reservation-list"><div className="reservation-list-heading"><div><p className="admin-eyebrow">LIVE BOOKING REGISTER</p><h2>Recent reservations</h2><small>{filteredReservations.length} of {reservations.length} stays</small></div><button type="button" onClick={() => void loadData()} disabled={loading}>↻ Refresh</button></div>
          <div className="reservation-filters" data-tour="reservation-filters"><label className="reservation-search"><span>SEARCH STAYS</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Guest, reference, room, email…" /></label><label><span>STATUS</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option>{["pending_payment", "confirmed", "checked_in", "checked_out", "cancelled", "expired", "no_show"].map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></label><label><span>STAYING ON</span><input type="date" value={stayDateFilter} onChange={(event) => setStayDateFilter(event.target.value)} /></label>{(search || statusFilter !== "all" || stayDateFilter) && <button type="button" onClick={() => { setSearch(""); setStatusFilter("all"); setStayDateFilter(""); }}>CLEAR</button>}</div>
          {loading ? <div className="inventory-empty"><h3>Loading reservations…</h3></div> : filteredReservations.length ? <div className="reservation-table-scroll"><table className="reservation-table"><thead><tr><th>REFERENCE / GUEST</th><th>ROOM &amp; STAY</th><th>STATUS</th><th>PAYMENT</th><th>TOTAL</th><th /></tr></thead><tbody>{filteredReservations.map((booking) => <tr key={booking.id}><td data-label="RESERVATION"><b>{booking.bookingReference}</b><span>{booking.guestName}</span><small>{booking.email} · {booking.phone}</small></td><td data-label="ROOM & STAY"><b>{booking.roomTypeName}{booking.roomNumbers.length ? ` · Room ${booking.roomNumbers.join(", ")}` : " · Not assigned"}</b><span>{booking.checkIn} → {booking.checkOut}</span><small>{booking.adultCount} adults · {booking.childCount} children · {booking.source.replaceAll("_", " ")}</small></td><td data-label="STATUS"><span className={`reservation-status reservation-${booking.status}`}>{booking.status.replaceAll("_", " ")}</span></td><td data-label="PAYMENT">{booking.payment ? <><span className={`reservation-status reservation-payment-${booking.payment.status}`}>{booking.payment.status.replaceAll("_", " ")}</span><small className="reservation-payment-provider">{(booking.payment.providerCode ?? booking.payment.method).replaceAll("_", " ")}</small></> : <span className="reservation-payment-none">Not recorded</span>}</td><td data-label="TOTAL"><b>{booking.financial ? `${booking.financial.currencyCode.trim()} ${Number(booking.financial.grandTotal).toLocaleString("en-NG")}` : "—"}</b></td><td data-label="ACTIONS"><button className="reservation-action" data-tour="reservation-details" type="button" onClick={() => { setRoomOptions(null); setRoomSelection(booking.roomAllocations?.map((room) => room.roomId) ?? []); setSelectedReservation(booking); }}>DETAILS</button>{canConfirmAfterPayment(booking) && <button className="reservation-action reservation-confirm-action" type="button" onClick={() => setConfirmationAction({ kind: "confirm", booking })} disabled={busy}>CONFIRM</button>}{canCancelPaidReservation(booking) && <button className="reservation-action reservation-cancel-action" type="button" onClick={() => setConfirmationAction({ kind: "cancel", booking })} disabled={busy}>CANCEL</button>}{booking.status === "confirmed" && <button className="reservation-action" type="button" onClick={() => void updateStay(booking.id, "check-in")} disabled={busy}>CHECK IN</button>}{booking.status === "checked_in" && <button className="reservation-action" type="button" onClick={() => void updateStay(booking.id, "check-out")} disabled={busy}>CHECK OUT</button>}</td></tr>)}</tbody></table></div> : <div className="inventory-empty"><span>⌂</span><h3>{reservations.length ? "No stays match these filters" : "No reservations yet"}</h3><p>{reservations.length ? "Try changing your search or clearing one of the filters." : "New website and front-desk reservations appear here as soon as the platform confirms them."}</p></div>}
        </section>
      </div>
      {selectedReservation && <div className="reservation-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedReservation(null); }}><section className="reservation-detail-modal" role="dialog" aria-modal="true" aria-labelledby="reservation-detail-title"><button type="button" className="reservation-modal-close" onClick={() => setSelectedReservation(null)} aria-label="Close reservation details">×</button><p className="admin-eyebrow">RESERVATION DETAILS · {selectedReservation.bookingReference}</p><h2 id="reservation-detail-title">{selectedReservation.guestName}</h2><div className="reservation-detail-status"><span className={`reservation-status reservation-${selectedReservation.status}`}>{selectedReservation.status.replaceAll("_", " ")}</span><span>{selectedReservation.source.replaceAll("_", " ")} booking</span></div><div className="reservation-detail-grid"><div><small>EMAIL</small><a href={`mailto:${selectedReservation.email}`}>{selectedReservation.email}</a></div><div><small>PHONE</small><a href={`tel:${selectedReservation.phone}`}>{selectedReservation.phone}</a></div><div><small>ROOM</small><b>{selectedReservation.roomTypeName}{selectedReservation.roomNumbers.length ? ` · ${selectedReservation.roomNumbers.join(", ")}` : " · Not assigned"}</b></div><div><small>STAY</small><b>{selectedReservation.checkIn} → {selectedReservation.checkOut}</b></div><div><small>TRAVELERS</small><b>{selectedReservation.adultCount} adults · {selectedReservation.childCount} children</b></div><div><small>BOOKING TOTAL</small><b>{selectedReservation.financial ? `${selectedReservation.financial.currencyCode.trim()} ${Number(selectedReservation.financial.grandTotal).toLocaleString("en-NG")}` : "Not available"}</b></div><div><small>PAYMENT STATUS</small><b>{selectedReservation.payment ? `${selectedReservation.payment.status.replaceAll("_", " ")} · ${selectedReservation.payment.providerCode ?? selectedReservation.payment.method}` : "No payment record"}</b></div><div><small>PAYMENT RECEIVED</small><b>{selectedReservation.payment?.receivedAt ? new Date(selectedReservation.payment.receivedAt).toLocaleString("en-NG") : "—"}</b></div></div>{(user.isSuperAdministrator || user.permissions.includes("bookings.manage")) && ["confirmed", "checked_in"].includes(selectedReservation.status) && <section className="reservation-room-assignment"><header><div><p className="admin-eyebrow">FRONT DESK</p><h3>Room assignment</h3><small>{selectedReservation.roomNumbers.length ? `Currently assigned: ${selectedReservation.roomNumbers.join(", ")}` : "No physical room assigned yet."}</small></div><button type="button" onClick={() => roomOptions ? setRoomOptions(null) : void loadRoomOptions(selectedReservation)} disabled={loadingRoomOptions || savingRoomAssignment}>{loadingRoomOptions ? "LOADING…" : roomOptions ? "CLOSE OPTIONS" : selectedReservation.roomNumbers.length ? "MOVE ROOM" : "ASSIGN ROOM"}</button></header>{loadingRoomOptions && <p className="reservation-room-loading">Checking room availability for these dates…</p>}{roomOptions && <><p className="reservation-room-hint">Choose exactly {selectedReservation.roomCount} room{selectedReservation.roomCount === 1 ? "" : "s"} of the same room type. Availability is rechecked when you save.</p><div className="reservation-room-options">{roomOptions.map((room) => { const checked = roomSelection.includes(room.id); const readiness = room.housekeepingStatus.replaceAll("_", " "); const availability = room.assigned ? "CURRENT ROOM" : room.available ? "AVAILABLE" : room.operationalStatus !== "operational" ? room.operationalStatus.replaceAll("_", " ").toUpperCase() : "BOOKED FOR THESE DATES"; return <label className={`reservation-room-option${checked ? " is-selected" : ""}${!room.available && !room.assigned ? " is-unavailable" : ""}`} key={room.id}><input type="checkbox" checked={checked} disabled={(!room.available && !room.assigned) || savingRoomAssignment} onChange={(event) => setRoomSelection((current) => event.target.checked ? [...current, room.id] : current.filter((id) => id !== room.id))}/><span className="reservation-room-option-copy"><b>Room {room.roomNumber}{room.floor ? ` · ${room.floor}` : ""}</b><small>{availability} · Housekeeping: {readiness}</small></span><i>{room.assigned ? "ASSIGNED" : room.available ? "SELECT" : "UNAVAILABLE"}</i></label>; })}</div><footer className="reservation-room-assignment-footer"><span>{roomSelection.length} of {selectedReservation.roomCount} selected</span><button type="button" className="inventory-primary-button" disabled={roomSelection.length !== selectedReservation.roomCount || savingRoomAssignment} onClick={() => void saveRoomAssignment(selectedReservation)}>{savingRoomAssignment ? "SAVING…" : "SAVE ROOM ASSIGNMENT"}</button></footer></>}</section>}<div className="reservation-detail-actions">{(["confirmed","checked_in","checked_out"].includes(selectedReservation.status)||selectedReservation.payment?.status==="successful")&&<button className="inventory-primary-button" type="button" onClick={()=>printBill({hotelName:siteConfig.hotel.name,hotelAddress:siteConfig.hotel.address,hotelPhone:siteConfig.hotel.primaryPhoneDisplay,hotelEmail:siteConfig.hotel.email,title:selectedReservation.payment?.status==="successful"?"Room booking payment receipt":"Reservation confirmation",reference:selectedReservation.bookingReference,issuedAt:selectedReservation.payment?.receivedAt??selectedReservation.payment?.createdAt??null,guestName:selectedReservation.guestName,guestEmail:selectedReservation.email,guestPhone:selectedReservation.phone,status:selectedReservation.payment?.status==="successful"?`Payment successful · reservation ${selectedReservation.status.replaceAll("_"," ")}`:`Reservation ${selectedReservation.status.replaceAll("_"," ")} · payment not recorded`,paymentMethod:selectedReservation.payment?.providerCode??selectedReservation.payment?.method,currencyCode:selectedReservation.financial?.currencyCode??"NGN",lines:[{description:`${selectedReservation.roomTypeName} · ${selectedReservation.checkIn} to ${selectedReservation.checkOut}${selectedReservation.roomNumbers.length?` · Room ${selectedReservation.roomNumbers.join(", ")}`:""} · ${selectedReservation.adultCount} adults, ${selectedReservation.childCount} children`,quantity:selectedReservation.roomCount,amount:selectedReservation.financial?.grandTotal??0}],totals:[{label:"Booking total",amount:selectedReservation.financial?.grandTotal??0,emphasize:true},...(selectedReservation.payment?.status==="successful"?[{label:"Payment received",amount:selectedReservation.payment.amount}]:[])],note:selectedReservation.payment?.status==="successful"?(["confirmed","checked_in","checked_out"].includes(selectedReservation.status)?"Payment was successfully recorded for this reservation.":"Payment was received, but the reservation is not confirmed. This document confirms payment only."):"Reservation confirmation only. No successful payment is recorded on this document."})}>{selectedReservation.payment?.status==="successful"?"PRINT PAYMENT RECEIPT":"PRINT RESERVATION"}</button>}{canConfirmAfterPayment(selectedReservation) && <button className="inventory-primary-button" type="button" onClick={() => setConfirmationAction({ kind: "confirm", booking: selectedReservation })}>CONFIRM AFTER PAYMENT REVIEW</button>}{canCancelPaidReservation(selectedReservation) && <button className="reservation-cancel-dialog-button" type="button" onClick={() => setConfirmationAction({ kind: "cancel", booking: selectedReservation })}>CANCEL RESERVATION</button>}{selectedReservation.status === "confirmed" && <button className="inventory-primary-button" type="button" onClick={() => void updateStay(selectedReservation.id, "check-in")} disabled={busy}>CHECK IN GUEST</button>}{selectedReservation.status === "checked_in" && <button className="inventory-primary-button" type="button" onClick={() => void updateStay(selectedReservation.id, "check-out")} disabled={busy}>CHECK OUT GUEST</button>}</div></section></div>}
      {confirmationAction && <div className="reservation-modal-backdrop reservation-confirm-backdrop" role="presentation"><section className="reservation-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="reservation-confirm-title" aria-describedby="reservation-confirm-copy"><p className="admin-eyebrow">{confirmationAction.kind === "cancel" ? "CANCEL CONFIRMED STAY" : "PAYMENT RECONCILIATION"}</p><h2 id="reservation-confirm-title">{confirmationAction.kind === "cancel" ? "Cancel this reservation?" : "Confirm this paid reservation?"}</h2><p id="reservation-confirm-copy">{confirmationAction.kind === "cancel" ? "This will cancel the confirmed stay and release its room. The payment will remain recorded; no refund will be issued by this action." : "The system will recheck the assigned room dates before confirming. If the room has since been booked, confirmation will be blocked."}</p><div className="reservation-confirm-dialog-actions"><button type="button" onClick={() => setConfirmationAction(null)} disabled={busy}>KEEP RESERVATION</button><button type="button" className={confirmationAction.kind === "cancel" ? "is-danger" : "is-primary"} disabled={busy} onClick={() => void updateStay(confirmationAction.booking.id, confirmationAction.kind).then((success) => { if (success) setConfirmationAction(null); })}>{busy ? "SAVING…" : confirmationAction.kind === "cancel" ? "YES, CANCEL" : "CONFIRM RESERVATION"}</button></div></section></div>}
      <footer className="reservations-foot"><span>REGALEMPIRE · FRONT DESK</span><span>Signed in as {user.email}</span></footer>
    </section>
  </main>;
}
