import { useEffect, useRef, useState } from "react";
import "./admin-menu.css";

const links = [
  ["Overview", "/admin/"], ["Rooms", "/admin/inventory/"], ["Reservations", "/admin/bookings/"],
  ["Guests", "/admin/guests/"], ["Finance", "/admin/finance/"], ["Payments", "/admin/payments/"],
  ["Refunds", "/admin/refunds/"], ["Operations", "/admin/operations/"], ["Site settings", "/admin/settings/"],
] as const;

export default function AdminMenuBar() {
  const path = window.location.pathname;
  const [open, setOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => { if (event.target instanceof Node && !navRef.current?.contains(event.target)) setOpen(false); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("pointerdown", onPointerDown); document.removeEventListener("keydown", onKeyDown); };
  }, []);
  return <nav className={`admin-menu-bar${open ? " is-open" : ""}`} aria-label="Super administrator menu" ref={navRef}>
    <button className="admin-menu-toggle" type="button" aria-expanded={open} aria-controls="admin-menu-dropdown" onClick={() => setOpen((value) => !value)}><span className="admin-menu-icon" aria-hidden="true"><i /><i /><i /></span><span>MENU</span><span className="admin-menu-current">{links.find(([, href]) => href === "/admin/" ? path === "/admin/" || path === "/admin" : path.startsWith(href))?.[0] ?? "NAVIGATION"}</span></button>
    {open && <div className="admin-menu-dropdown" id="admin-menu-dropdown">{links.map(([label, href]) => {
      const active = href === "/admin/" ? path === "/admin/" || path === "/admin" : path.startsWith(href);
      return <a href={href} key={href} className={active ? "is-active" : undefined} aria-current={active ? "page" : undefined} onClick={() => setOpen(false)}><span>{label}</span><b>↗</b></a>;
    })}</div>}
  </nav>;
}
