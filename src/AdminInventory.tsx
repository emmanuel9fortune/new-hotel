import { FormEvent, useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import "./admin-inventory.css";
import AdminMenuBar from "./AdminMenuBar";

export type AdminSessionUser = {
  id: string; email: string; firstName: string; lastName: string;
  isSuperAdministrator: boolean; roles: string[]; permissions: string[];
};
type RoomType = {
  id: string; name: string; slug: string; description: string; maxAdults: number; maxChildren: number;
  maxOccupancy: number; sizeSqft: number | null; defaultNightlyRate: string; currencyCode: string;
  imageUrl: string; isBookable: boolean;
};
type PhysicalRoom = {
  id: string; roomTypeId: string; roomTypeName: string; roomNumber: string; baseNightlyRate: string; currencyCode: string; floor: string | null;
  operationalStatus: "operational" | "out_of_service" | "maintenance";
  occupancyStatus: "available" | "reserved" | "occupied" | "out_of_service" | "maintenance";
  housekeepingStatus: "clean" | "dirty" | "in_progress" | "inspected"; notes: string | null; imageUrls: string[];
};
type InventoryResponse = { canManage?: boolean; roomTypes?: RoomType[]; rooms?: PhysicalRoom[]; error?: string };
type RoomForm = {
  roomNumber: string; roomTypeId: string; floor: string; notes: string;
  operationalStatus: PhysicalRoom["operationalStatus"]; housekeepingStatus: PhysicalRoom["housekeepingStatus"];
  imageUrls: string[];
};
type TypeForm = {
  name: string; description: string; maxAdults: string; maxChildren: string; maxOccupancy: string;
  sizeSqft: string; defaultNightlyRate: string; imageUrl: string; isBookable: boolean;
};
type Props = { user: AdminSessionUser; onSignOut: () => void; signingOut: boolean };
type RoomTypeDraft = { editorKey: string; form: TypeForm; savedAt: number };

const emptyRoom: RoomForm = { roomNumber: "", roomTypeId: "", floor: "", notes: "", operationalStatus: "operational", housekeepingStatus: "dirty", imageUrls: [] };
const emptyType: TypeForm = { name: "", description: "", maxAdults: "2", maxChildren: "0", maxOccupancy: "2", sizeSqft: "", defaultNightlyRate: "", imageUrl: "", isBookable: true };
const money = (amount: string | number) => "₦" + Number(amount).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const roomTypeDraftPrefix = "regal-empire-room-type-draft:";
function roomTypeDraft(editorKey: string): RoomTypeDraft | null {
  try {
    const raw = localStorage.getItem(roomTypeDraftPrefix + editorKey);
    if (!raw) return null;
    const draft = JSON.parse(raw) as Partial<RoomTypeDraft>;
    const form = draft.form;
    if (draft.editorKey !== editorKey || typeof draft.savedAt !== "number" || !form || typeof form.name !== "string"
      || typeof form.description !== "string" || typeof form.maxAdults !== "string" || typeof form.maxChildren !== "string"
      || typeof form.maxOccupancy !== "string" || typeof form.sizeSqft !== "string" || typeof form.defaultNightlyRate !== "string"
      || typeof form.imageUrl !== "string" || typeof form.isBookable !== "boolean") return null;
    return draft as RoomTypeDraft;
  } catch { return null; }
}
function latestRoomTypeDraft(roomTypes: RoomType[]): RoomTypeDraft | null {
  try {
    const knownKeys = new Set(["new", ...roomTypes.map((roomType) => roomType.id)]);
    const drafts = [...knownKeys].map(roomTypeDraft).filter((draft): draft is RoomTypeDraft => Boolean(draft));
    return drafts.sort((left, right) => right.savedAt - left.savedAt)[0] ?? null;
  } catch { return null; }
}

async function api(path: string, method = "GET", body?: unknown) {
  const response = await fetch(siteConfig.apiBaseUrl + path, {
    method, credentials: "same-origin", cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (response.status === 401) {
    window.location.replace("/admin/login/");
    throw new Error("Your session ended. Sign in again.");
  }
  if (!response.ok) throw new Error(data.error ?? "The request could not be completed.");
  return data;
}

export default function AdminInventory({ user, onSignOut, signingOut }: Props) {
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [rooms, setRooms] = useState<PhysicalRoom[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [tab, setTab] = useState<"rooms" | "types">("rooms");
  const [roomEditor, setRoomEditor] = useState<"new" | PhysicalRoom | null>(null);
  const [roomForm, setRoomForm] = useState<RoomForm>(emptyRoom);
  const [typeEditor, setTypeEditor] = useState<"new" | RoomType | null>(null);
  const [typeForm, setTypeForm] = useState<TypeForm>(emptyType);

  async function load(restoreDraft = false) {
    setLoading(true);
    setPageError("");
    try {
      const result = await api("/admin/inventory") as InventoryResponse;
      setRoomTypes(result.roomTypes ?? []);
      setRooms(result.rooms ?? []);
      setCanManage(Boolean(result.canManage));
      if (restoreDraft) {
        const draft = latestRoomTypeDraft(result.roomTypes ?? []);
        if (draft) {
          const editor = draft.editorKey === "new" ? "new" : result.roomTypes?.find((roomType) => roomType.id === draft.editorKey);
          if (editor) {
            setTab("types");
            setTypeForm(draft.form);
            setTypeEditor(editor);
            setNotice("Your unfinished room type draft was restored.");
          }
        }
      }
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Room inventory is unavailable.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(true); }, []);

  const typeDraftKey = typeEditor === "new" ? "new" : typeEditor?.id ?? null;
  useEffect(() => {
    if (!typeDraftKey) return;
    try {
      localStorage.setItem(roomTypeDraftPrefix + typeDraftKey, JSON.stringify({ editorKey: typeDraftKey, form: typeForm, savedAt: Date.now() } satisfies RoomTypeDraft));
    } catch { /* Keep editing if browser storage is unavailable. */ }
  }, [typeDraftKey, typeForm]);

  const stats = useMemo(() => ({
    total: rooms.length,
    operational: rooms.filter((room) => room.operationalStatus === "operational").length,
    maintenance: rooms.filter((room) => room.operationalStatus === "maintenance").length,
    categories: roomTypes.length,
  }), [rooms, roomTypes]);

  function editRoom(room: PhysicalRoom | null) {
    setRoomForm(room ? {
      roomNumber: room.roomNumber, roomTypeId: room.roomTypeId, floor: room.floor ?? "",
      notes: room.notes ?? "", operationalStatus: room.operationalStatus, housekeepingStatus: room.housekeepingStatus, imageUrls: room.imageUrls ?? [],
    } : { ...emptyRoom, roomTypeId: roomTypes[0]?.id ?? "" });
    setRoomEditor(room ?? "new");
    setNotice("");
  }

  function editType(type: RoomType | null) {
    const editorKey = type?.id ?? "new";
    const draft = roomTypeDraft(editorKey);
    setTypeForm(draft?.form ?? (type ? {
      name: type.name, description: type.description, maxAdults: String(type.maxAdults),
      maxChildren: String(type.maxChildren), maxOccupancy: String(type.maxOccupancy),
      sizeSqft: type.sizeSqft === null ? "" : String(type.sizeSqft),
      defaultNightlyRate: String(Number(type.defaultNightlyRate)), imageUrl: type.imageUrl, isBookable: type.isBookable,
    } : { ...emptyType }));
    setTypeEditor(type ?? "new");
    setNotice(draft ? "Your unfinished room type draft was restored." : "");
  }

  async function saveRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!roomEditor) return;
    setBusy(true);
    setNotice("");
    const editing = roomEditor !== "new";
    try {
      await api(editing ? "/admin/rooms/" + (roomEditor as PhysicalRoom).id : "/admin/rooms", editing ? "PATCH" : "POST", {
        roomNumber: roomForm.roomNumber, roomTypeId: roomForm.roomTypeId,
        floor: roomForm.floor || null, notes: roomForm.notes || null,
        operationalStatus: roomForm.operationalStatus, housekeepingStatus: roomForm.housekeepingStatus, imageUrls: roomForm.imageUrls,
      });
      setRoomEditor(null);
      setNotice(editing ? "Room details updated." : "Room added to inventory.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The room could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function saveType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!typeEditor) return;
    setBusy(true);
    setNotice("");
    const editing = typeEditor !== "new";
    const payload = {
      name: typeForm.name, description: typeForm.description, maxAdults: Number(typeForm.maxAdults),
      maxChildren: Number(typeForm.maxChildren), maxOccupancy: Number(typeForm.maxOccupancy),
      sizeSqft: typeForm.sizeSqft ? Number(typeForm.sizeSqft) : null,
      defaultNightlyRate: Number(typeForm.defaultNightlyRate), imageUrl: typeForm.imageUrl, isBookable: typeForm.isBookable,
    };
    try {
      await api(editing ? "/admin/room-types/" + (typeEditor as RoomType).id : "/admin/room-types", editing ? "PATCH" : "POST", payload);
      try { localStorage.removeItem(roomTypeDraftPrefix + typeDraftKey); } catch { /* Saving the room type is already complete. */ }
      setTypeEditor(null);
      setNotice(editing ? "Room type updated." : "Room type created.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The room type could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadRoomTypeImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!(["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      setNotice("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setNotice("Images must be 8 MB or smaller.");
      return;
    }
    setUploadingImage(true);
    setNotice("");
    try {
      const response = await fetch(siteConfig.apiBaseUrl + "/admin/media/room-types", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": file.type }, body: file,
      });
      const result = await response.json().catch(() => ({})) as { imageUrl?: string; error?: string };
      if (response.status === 401) {
        window.location.replace("/admin/login/");
        return;
      }
      if (!response.ok || !result.imageUrl) throw new Error(result.error ?? "The image could not be uploaded.");
      setTypeForm((current) => ({ ...current, imageUrl: result.imageUrl! }));
      setNotice("Image uploaded. Save the room type to apply it.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The image could not be uploaded.");
    } finally {
      setUploadingImage(false);
    }
  }

  async function uploadRoomImages(event: React.ChangeEvent<HTMLInputElement>, replaceIndex?: number) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    if (replaceIndex !== undefined && files.length !== 1) {
      setNotice("Choose one image to replace this photo.");
      return;
    }
    if (replaceIndex === undefined && roomForm.imageUrls.length + files.length > 6) {
      setNotice("A room can have up to 6 images.");
      return;
    }
    if (files.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024)) {
      setNotice("Choose JPEG, PNG, or WebP images, each 8 MB or smaller.");
      return;
    }
    setUploadingImage(true);
    setNotice("");
    try {
      const uploaded = await Promise.all(files.map(async (file) => {
        const response = await fetch(siteConfig.apiBaseUrl + "/admin/media/rooms", {
          method: "POST", credentials: "same-origin", cache: "no-store",
          headers: { "Content-Type": file.type }, body: file,
        });
        const result = await response.json().catch(() => ({})) as { imageUrl?: string; error?: string };
        if (response.status === 401) {
          window.location.replace("/admin/login/");
          throw new Error("Your session ended. Sign in again.");
        }
        if (!response.ok || !result.imageUrl) throw new Error(result.error ?? "A room image could not be uploaded.");
        return result.imageUrl;
      }));
      setRoomForm((current) => ({ ...current, imageUrls: replaceIndex === undefined
        ? [...current.imageUrls, ...uploaded]
        : current.imageUrls.map((url, index) => index === replaceIndex ? uploaded[0] : url) }));
      setNotice(replaceIndex === undefined ? "Room images uploaded. Save the room to keep them with this record." : "Replacement image uploaded. Save the room to replace the previous photo.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Room images could not be uploaded.");
    } finally {
      setUploadingImage(false);
    }
  }

  if (loading) return <main className="admin-loading"><span className="admin-spinner" />Loading room inventory</main>;

  return <main className="admin-shell admin-inventory-shell">
    <header className="admin-topbar">
      <a href="/" className="admin-top-brand"><img src={siteConfig.assetsBaseUrl + "/2026/05/regalempirelogo_nobg-255x255.webp"} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a>
      <div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><button type="button" onClick={onSignOut} disabled={signingOut}>Sign out ↗</button></div>
    </header><AdminMenuBar user={user} />
    <section className="inventory-page">
      <a href="/admin/" className="inventory-back-link">← BACK TO OVERVIEW</a>
      <div className="inventory-heading"><div><p className="admin-eyebrow">HOTEL OPERATIONS · INVENTORY</p><h1>Rooms &amp; room types</h1><p>Manage the hotel’s room categories and physical room list.</p></div>{canManage && <button className="inventory-primary-button" data-tour="inventory-add" type="button" onClick={() => tab === "rooms" ? editRoom(null) : editType(null)}>＋ {tab === "rooms" ? "ADD A ROOM" : "ADD ROOM TYPE"}</button>}</div>
      {pageError && <div className="inventory-alert" role="alert">{pageError}<button type="button" onClick={() => void load()}>Retry</button></div>}
      {notice && <div className="inventory-toast" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}>×</button></div>}
      <div className="inventory-stats" data-tour="inventory-stats"><article><span>PHYSICAL ROOMS</span><b>{stats.total}</b></article><article><span>OPERATIONAL</span><b>{stats.operational}</b></article><article><span>IN MAINTENANCE</span><b>{stats.maintenance}</b></article><article><span>ROOM TYPES</span><b>{stats.categories}</b></article></div>
      <div className="inventory-tabs" data-tour="inventory-tabs" role="tablist" aria-label="Inventory categories">
        <button type="button" role="tab" aria-selected={tab === "rooms"} onClick={() => setTab("rooms")}>Physical rooms <span>{rooms.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "types"} onClick={() => setTab("types")}>Room types <span>{roomTypes.length}</span></button>
      </div>
      {tab === "rooms" ? <section className="inventory-table-card" data-tour="inventory-list" aria-label="Physical rooms">
        <div className="inventory-card-heading"><div><h2>Physical room list</h2><p>Each physical room is assigned to one room type.</p></div>{canManage && <button type="button" onClick={() => editRoom(null)}>＋ Add room</button>}</div>
        {rooms.length ? <div className="inventory-table-scroll"><table className="inventory-table"><thead><tr><th>ROOM</th><th>PHOTOS</th><th>ROOM TYPE</th><th>BASE RATE / NIGHT</th><th>FLOOR</th><th>OPERATIONAL</th><th>STAY STATUS</th><th>HOUSEKEEPING</th>{canManage && <th />}</tr></thead><tbody>{rooms.map((room) => <tr key={room.id}><td><b>{room.roomNumber}</b></td><td>{room.imageUrls?.[0] ? <img className="inventory-room-thumb" src={room.imageUrls[0]} alt={`Room ${room.roomNumber}`} /> : <span className="inventory-no-photo">—</span>}</td><td>{room.roomTypeName}</td><td><b>{money(room.baseNightlyRate)}</b></td><td>{room.floor || "—"}</td><td><span className={"inventory-status status-" + room.operationalStatus}>{room.operationalStatus.replaceAll("_", " ")}</span></td><td><span className={`inventory-status room-stay-${room.occupancyStatus}`}>{room.occupancyStatus.replaceAll("_", " ")}</span></td><td><span className={"inventory-status housekeeping-" + room.housekeepingStatus}>{room.housekeepingStatus.replaceAll("_", " ")}</span></td>{canManage && <td><button className="inventory-row-edit" type="button" onClick={() => editRoom(room)}>Edit</button></td>}</tr>)}</tbody></table></div> : <div className="inventory-empty"><span>⌂</span><h3>No physical rooms have been entered yet.</h3><p>Add the hotel’s actual room numbers and assign each one to a room type. Availability checks depend on this inventory.</p>{canManage && <button className="inventory-primary-button" type="button" onClick={() => editRoom(null)}>ADD THE FIRST ROOM</button>}</div>}
      </section> : <section className="inventory-type-grid" data-tour="inventory-list" aria-label="Room types">
        {roomTypes.map((type) => <article className={"inventory-type-card" + (type.isBookable ? "" : " is-unbookable")} key={type.id}><div className="inventory-type-top"><span className="inventory-type-slug">{type.slug}</span><span className={"inventory-bookable" + (type.isBookable ? " active" : "")}>{type.isBookable ? "BOOKABLE" : "HIDDEN FROM BOOKINGS"}</span></div><h2>{type.name}</h2><p className="inventory-type-description">{type.description || "No room description has been added."}</p><div className="inventory-type-facts"><span><b>{type.maxOccupancy}</b> guests</span><span><b>{type.sizeSqft ?? "—"}</b> ft²</span><span><b>{rooms.filter((room) => room.roomTypeId === type.id).length}</b> physical rooms</span></div><div className="inventory-type-bottom"><div><span>DEFAULT NIGHTLY RATE</span><b>{money(type.defaultNightlyRate)}</b></div>{canManage && <button type="button" className="inventory-row-edit" onClick={() => editType(type)}>Edit type</button>}</div></article>)}
        {!roomTypes.length && <div className="inventory-empty"><span>◈</span><h3>No room types have been added.</h3><p>Create a room category before assigning physical rooms.</p></div>}
      </section>}
    </section>
    {roomEditor && <div className="inventory-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRoomEditor(null); }}><section className="inventory-modal" data-tour="inventory-room-form" role="dialog" aria-modal="true" aria-labelledby="room-modal-title"><button className="inventory-modal-close" type="button" aria-label="Close" onClick={() => setRoomEditor(null)}>×</button><p className="admin-eyebrow">PHYSICAL INVENTORY</p><h2 id="room-modal-title">{roomEditor === "new" ? "Add a room" : "Edit room " + roomForm.roomNumber}</h2><p className="inventory-modal-intro">Use the room number used by the hotel team. This record represents one physical room.</p><form onSubmit={(event) => void saveRoom(event)} className="inventory-form"><label>ROOM NUMBER<input autoFocus maxLength={32} value={roomForm.roomNumber} onChange={(event) => setRoomForm({ ...roomForm, roomNumber: event.target.value })} required /></label><label>ROOM TYPE<select value={roomForm.roomTypeId} onChange={(event) => setRoomForm({ ...roomForm, roomTypeId: event.target.value })} required><option value="" disabled>Select a room type</option>{roomTypes.map((type) => <option value={type.id} key={type.id}>{type.name}</option>)}</select></label><div className="inventory-room-price-summary"><span>BASE PRICE PER NIGHT</span><b>{roomTypes.find((type) => type.id === roomForm.roomTypeId) ? money(roomTypes.find((type) => type.id === roomForm.roomTypeId)!.defaultNightlyRate) : "Select a room type"}</b><small>Pricing is managed on the room type and shared by its rooms.</small></div><label>FLOOR<input maxLength={32} value={roomForm.floor} onChange={(event) => setRoomForm({ ...roomForm, floor: event.target.value })} placeholder="e.g. Ground floor" /></label><div className="inventory-form-pair"><label>OPERATIONAL STATUS<select value={roomForm.operationalStatus} onChange={(event) => setRoomForm({ ...roomForm, operationalStatus: event.target.value as RoomForm["operationalStatus"] })}><option value="operational">Operational</option><option value="maintenance">Maintenance</option><option value="out_of_service">Out of service</option></select></label><label>HOUSEKEEPING<select value={roomForm.housekeepingStatus} onChange={(event) => setRoomForm({ ...roomForm, housekeepingStatus: event.target.value as RoomForm["housekeepingStatus"] })}><option value="dirty">Dirty</option><option value="clean">Clean</option><option value="in_progress">In progress</option><option value="inspected">Inspected</option></select></label></div><label>INTERNAL NOTES<textarea maxLength={2000} rows={3} value={roomForm.notes} onChange={(event) => setRoomForm({ ...roomForm, notes: event.target.value })} /></label><div className="inventory-image-upload" data-tour="inventory-room-images"><label>ROOM PHOTOS<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => void uploadRoomImages(event)} disabled={uploadingImage || roomForm.imageUrls.length >= 6} /><small>Up to 6 JPEG, PNG, or WebP images · 8 MB each</small></label>{roomForm.imageUrls.length > 0 && <div className="inventory-image-preview-grid">{roomForm.imageUrls.map((url, index) => <div key={url}><img src={url} alt={`Room ${roomForm.roomNumber || "photo"}, photo ${index + 1}`} /><label className="inventory-image-replace" title="Replace this image">↻ Replace<input type="file" accept="image/jpeg,image/png,image/webp" aria-label={`Replace room photo ${index + 1}`} onChange={(event) => void uploadRoomImages(event, index)} disabled={uploadingImage} /></label><button type="button" aria-label={`Remove room photo ${index + 1}`} onClick={() => setRoomForm((current) => ({ ...current, imageUrls: current.imageUrls.filter((item) => item !== url) }))}>×</button></div>)}</div>}</div><div className="inventory-form-actions"><button className="inventory-secondary-button" type="button" onClick={() => setRoomEditor(null)}>Cancel</button><button className="inventory-primary-button" data-tour="inventory-room-save" type="submit" disabled={busy || uploadingImage}>{busy ? "SAVING…" : uploadingImage ? "UPLOADING…" : roomEditor === "new" ? "ADD ROOM" : "SAVE CHANGES"}</button></div></form></section></div>}
    {typeEditor && <div className="inventory-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTypeEditor(null); }}><section className="inventory-modal" role="dialog" aria-modal="true" aria-labelledby="type-modal-title"><button className="inventory-modal-close" type="button" aria-label="Close" onClick={() => setTypeEditor(null)}>×</button><p className="admin-eyebrow">ROOM CATALOG</p><h2 id="type-modal-title">{typeEditor === "new" ? "Add a room type" : "Edit " + typeForm.name}</h2><p className="inventory-modal-intro">Room size and nightly price are required. Your draft saves automatically in this browser until you add the room type.</p><form onSubmit={(event) => void saveType(event)} className="inventory-form"><label>ROOM TYPE NAME<input autoFocus maxLength={120} value={typeForm.name} onChange={(event) => setTypeForm({ ...typeForm, name: event.target.value })} required /></label><label>DESCRIPTION<textarea maxLength={5000} rows={3} value={typeForm.description} onChange={(event) => setTypeForm({ ...typeForm, description: event.target.value })} /></label><div className="inventory-form-pair"><label>DEFAULT RATE PER NIGHT (₦)<input type="number" min="1" step="0.01" value={typeForm.defaultNightlyRate} onChange={(event) => setTypeForm({ ...typeForm, defaultNightlyRate: event.target.value })} required /></label><label>SIZE (FT²)<input type="number" min="1" step="1" value={typeForm.sizeSqft} onChange={(event) => setTypeForm({ ...typeForm, sizeSqft: event.target.value })} required /></label></div><div className="inventory-form-triple"><label>ADULTS<input type="number" min="1" max="20" value={typeForm.maxAdults} onChange={(event) => setTypeForm({ ...typeForm, maxAdults: event.target.value })} required /></label><label>CHILDREN<input type="number" min="0" max="20" value={typeForm.maxChildren} onChange={(event) => setTypeForm({ ...typeForm, maxChildren: event.target.value })} required /></label><label>TOTAL GUESTS<input type="number" min="1" max="30" value={typeForm.maxOccupancy} onChange={(event) => setTypeForm({ ...typeForm, maxOccupancy: event.target.value })} required /></label></div><div className="inventory-image-upload" data-tour="inventory-type-images"><label>UPLOAD ROOM IMAGE<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadRoomTypeImage(event)} disabled={uploadingImage} /><small>JPEG, PNG, or WebP · up to 8 MB</small></label>{typeForm.imageUrl && <img src={typeForm.imageUrl} alt="Room type preview" />}</div><label>IMAGE URL<input type="text" inputMode="url" maxLength={2048} value={typeForm.imageUrl} onChange={(event) => setTypeForm({ ...typeForm, imageUrl: event.target.value })} placeholder="Upload an image or paste an existing URL" /></label><label className="inventory-checkbox"><input type="checkbox" checked={typeForm.isBookable} onChange={(event) => setTypeForm({ ...typeForm, isBookable: event.target.checked })} />Show this room type on public booking forms</label><div className="inventory-form-actions"><button className="inventory-secondary-button" type="button" onClick={() => setTypeEditor(null)}>Cancel</button><button className="inventory-primary-button" data-tour="inventory-type-save" type="submit" disabled={busy || uploadingImage}>{busy ? "SAVING…" : uploadingImage ? "UPLOADING…" : typeEditor === "new" ? "CREATE ROOM TYPE" : "SAVE CHANGES"}</button></div></form></section></div>}
  </main>;
}
