import { useEffect, useRef, useState } from "react";
import GuideCenter from "./GuideCenter";
import "./admin-menu.css";

type AccessUser = { permissions: string[]; isSuperAdministrator: boolean };
const links: Array<{ label:string; href:string; permissions:string[] }> = [
  { label:"Overview", href:"/admin/", permissions:[] },
  { label:"Rooms", href:"/admin/inventory/", permissions:["rooms.read"] },
  { label:"Reservations", href:"/admin/bookings/", permissions:["bookings.read"] },
  { label:"Guests", href:"/admin/guests/", permissions:["guests.read"] },
  { label:"Finance", href:"/admin/finance/", permissions:["payments.read"] },
  { label:"Daily close", href:"/admin/finance/daily-close/", permissions:["payments.manage"] },
  { label:"Guest billing", href:"/admin/folios/", permissions:["folios.read"] },
  { label:"Service bills", href:"/admin/service-sales/", permissions:["service_sales.read"] },
  { label:"Service catalog & stock", href:"/admin/service-catalog/", permissions:["service_catalog.read"] },
  { label:"Payments", href:"/admin/payments/", permissions:["gateways.manage"] },
  { label:"Refunds", href:"/admin/refunds/", permissions:["payments.read"] },
  { label:"Expenses", href:"/admin/expenses/", permissions:["payments.read"] },
  { label:"Operations", href:"/admin/operations/", permissions:["housekeeping.read","maintenance.read"] },
  { label:"Staff access", href:"/admin/staff/", permissions:["staff.manage"] },
  { label:"Staff activity", href:"/admin/staff-activity/", permissions:["staff.manage"] },
  { label:"My security", href:"/admin/security/", permissions:[] },
  { label:"Site settings", href:"/admin/settings/", permissions:["settings.manage"] },
];

export default function AdminMenuBar({ user }: { user:AccessUser }) {
  const path = window.location.pathname;
  const visibleLinks = links.filter((link) => user.isSuperAdministrator || link.permissions.length === 0 || link.permissions.some((permission) => user.permissions.includes(permission)));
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
    <button className="admin-menu-toggle" data-tour="admin-menu" type="button" aria-expanded={open} aria-controls="admin-menu-dropdown" onClick={() => setOpen((value) => !value)}><span className="admin-menu-icon" aria-hidden="true"><i /><i /><i /></span><span>MENU</span><span className="admin-menu-current">{visibleLinks.find(({href}) => href === "/admin/" ? path === "/admin/" || path === "/admin" : path.startsWith(href))?.label ?? "NAVIGATION"}</span></button>
    {open && <div className="admin-menu-dropdown" id="admin-menu-dropdown">{visibleLinks.map(({label,href}) => {
      const active = href === "/admin/" ? path === "/admin/" || path === "/admin" : path.startsWith(href);
      return <a href={href} key={href} className={active ? "is-active" : undefined} aria-current={active ? "page" : undefined} onClick={() => setOpen(false)}><span>{label}</span><b>↗</b></a>;
    })}</div>}
    <GuideCenter audience="staff" permissions={user.permissions} isSuperAdministrator={user.isSuperAdministrator} />
  </nav>;
}
