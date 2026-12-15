import { FormEvent, useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-operations.css";

type Room = { id: string; roomNumber: string; roomTypeName: string; operationalStatus: string; housekeepingStatus: string };
type Staff = { id: string; firstName: string; lastName: string; jobTitle: string | null; department: string | null };
type Task = { id: string; roomId: string; roomNumber: string; roomTypeName: string; taskType: string; priority: string; status: string; assignedStaffId: string | null; assignedFirstName: string | null; assignedLastName: string | null; scheduledFor: string | null; startedAt: string | null; completedAt: string | null; notes: string | null; createdAt: string };
type Maintenance = { id: string; roomId: string | null; roomNumber: string | null; locationDescription: string; category: string; priority: string; status: string; description: string; assignedStaffId: string | null; assignedFirstName: string | null; assignedLastName: string | null; reportedAt: string; dueAt: string | null; resolvedAt: string | null; resolutionNotes: string | null };
type OperationsData = { canReadHousekeeping?: boolean; canManageHousekeeping?: boolean; canReadMaintenance?: boolean; canManageMaintenance?: boolean; rooms?: Room[]; staff?: Staff[]; housekeepingTasks?: Task[]; maintenanceRequests?: Maintenance[]; error?: string };
type TaskForm = { roomId: string; taskType: string; priority: string; assignedStaffId: string; scheduledFor: string; notes: string };
type MaintenanceForm = { roomId: string; locationDescription: string; category: string; priority: string; description: string };

const taskTypes = ["checkout_clean", "stayover_clean", "deep_clean", "inspection", "linen_change", "other"];
const taskStatuses = ["open", "assigned", "in_progress", "completed", "cancelled"];
const maintenanceStatuses = ["open", "assigned", "in_progress", "resolved", "cancelled"];
const priorities = ["low", "normal", "high", "urgent"];
const titleCase = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const dateTime = (value: string | null) => value ? new Date(value).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }) : "Not scheduled";

export default function AdminOperations({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [data, setData] = useState<OperationsData>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"housekeeping" | "maintenance">("housekeeping");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modal, setModal] = useState<"task" | "maintenance" | null>(null);
  const [taskDrafts, setTaskDrafts] = useState<Record<string, { status: string; assignedStaffId: string }>>({});
  const [maintenanceDrafts, setMaintenanceDrafts] = useState<Record<string, { status: string; assignedStaffId: string; resolutionNotes: string }>>({});
  const [taskForm, setTaskForm] = useState<TaskForm>({ roomId: "", taskType: "checkout_clean", priority: "normal", assignedStaffId: "", scheduledFor: "", notes: "" });
  const [maintenanceForm, setMaintenanceForm] = useState<MaintenanceForm>({ roomId: "", locationDescription: "", category: "plumbing", priority: "normal", description: "" });

  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/operations`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as OperationsData;
      if (!response.ok) throw new Error(result.error ?? "Hotel operations could not be loaded.");
      setData(result);
      setTaskDrafts(Object.fromEntries((result.housekeepingTasks ?? []).map((task) => [task.id, { status: task.status, assignedStaffId: task.assignedStaffId ?? "" }])));
      setMaintenanceDrafts(Object.fromEntries((result.maintenanceRequests ?? []).map((request) => [request.id, { status: request.status, assignedStaffId: request.assignedStaffId ?? "", resolutionNotes: request.resolutionNotes ?? "" }])));
      if (!result.canReadHousekeeping) setTab("maintenance");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Hotel operations could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  const tasks = data.housekeepingTasks ?? [];
  const maintenance = data.maintenanceRequests ?? [];
  const visibleTasks = useMemo(() => tasks.filter((task) => {
    const query = search.trim().toLowerCase();
    return (!query || [task.roomNumber, task.roomTypeName, task.taskType, task.notes ?? "", task.assignedFirstName ?? "", task.assignedLastName ?? ""].some((value) => value.toLowerCase().includes(query))) && (statusFilter === "all" || task.status === statusFilter);
  }), [tasks, search, statusFilter]);
  const visibleMaintenance = useMemo(() => maintenance.filter((request) => {
    const query = search.trim().toLowerCase();
    return (!query || [request.roomNumber ?? "", request.locationDescription, request.category, request.description, request.assignedFirstName ?? "", request.assignedLastName ?? ""].some((value) => value.toLowerCase().includes(query))) && (statusFilter === "all" || request.status === statusFilter);
  }), [maintenance, search, statusFilter]);

  async function send(path: string, method: "POST" | "PATCH", body: unknown, success: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}${path}`, { method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "The operation could not be saved.");
      setNotice(result.message ?? success); setModal(null); await load(); return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The operation could not be saved."); return false; }
    finally { setBusy(false); }
  }
  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await send("/admin/housekeeping-tasks", "POST", { ...taskForm, scheduledFor: taskForm.scheduledFor ? new Date(taskForm.scheduledFor).toISOString() : null }, "Task created.");
    if (ok) setTaskForm({ roomId: "", taskType: "checkout_clean", priority: "normal", assignedStaffId: "", scheduledFor: "", notes: "" });
  }
  async function createMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await send("/admin/maintenance-requests", "POST", maintenanceForm, "Maintenance request submitted.");
    if (ok) setMaintenanceForm({ roomId: "", locationDescription: "", category: "plumbing", priority: "normal", description: "" });
  }
  function updateTask(task: Task) {
    const draft = taskDrafts[task.id] ?? { status: task.status, assignedStaffId: task.assignedStaffId ?? "" };
    void send(`/admin/housekeeping-tasks/${task.id}`, "PATCH", draft, "Task updated.");
  }
  function updateMaintenance(request: Maintenance) {
    const draft = maintenanceDrafts[request.id] ?? { status: request.status, assignedStaffId: request.assignedStaffId ?? "", resolutionNotes: request.resolutionNotes ?? "" };
    void send(`/admin/maintenance-requests/${request.id}`, "PATCH", draft, "Maintenance request updated.");
  }

  const activeTasks = tasks.filter((task) => !["completed", "cancelled"].includes(task.status)).length;
  const activeIssues = maintenance.filter((request) => !["resolved", "cancelled"].includes(request.status)).length;
  const needsAttention = (data.rooms ?? []).filter((room) => room.housekeepingStatus === "dirty" || room.operationalStatus !== "operational").length;
  const staffOptions = (data.staff ?? []).map((member) => <option key={member.id} value={member.id}>{member.firstName} {member.lastName}{member.department ? ` · ${member.department}` : ""}</option>);

  return <main className="admin-shell">
    <header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><a href="/admin/">Dashboard</a><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header>
    <AdminMenuBar user={user} />
    <section className="operations-page">
      <a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a>
      <div className="operations-heading"><div><p className="admin-eyebrow">HOTEL OPERATIONS · SERVICE &amp; UPKEEP</p><h1>Hotel operations</h1><p>Coordinate room readiness, housekeeping assignments, and maintenance follow-up.</p></div><a className="inventory-secondary-button" href="/admin/inventory/">ROOM INVENTORY ↗</a></div>
      <div className="operations-stats" data-tour="operations-stats"><article><span>ROOMS NEEDING ATTENTION</span><b>{needsAttention}</b><small>Dirty or out of service</small></article><article><span>OPEN HOUSEKEEPING TASKS</span><b>{activeTasks}</b><small>Awaiting completion</small></article><article><span>OPEN MAINTENANCE</span><b>{activeIssues}</b><small>Reported issues in progress</small></article></div>
      {error && <div className="operations-alert" role="alert">{error}<button type="button" onClick={() => void load()}>RETRY</button></div>}{notice && <div className="operations-notice" role="status">{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss">×</button></div>}
      <section className="operations-workspace"><div className="operations-tabs" data-tour="operations-tabs" role="tablist" aria-label="Hotel operations areas">{data.canReadHousekeeping && <button type="button" role="tab" aria-selected={tab === "housekeeping"} className={tab === "housekeeping" ? "active" : ""} onClick={() => { setTab("housekeeping"); setStatusFilter("all"); }}>Housekeeping <span>{activeTasks}</span></button>}{data.canReadMaintenance && <button type="button" role="tab" aria-selected={tab === "maintenance"} className={tab === "maintenance" ? "active" : ""} onClick={() => { setTab("maintenance"); setStatusFilter("all"); }}>Maintenance <span>{activeIssues}</span></button>}</div>
        <div className="operations-toolbar"><div><p className="admin-eyebrow">{tab === "housekeeping" ? "ROOM CARE" : "REPAIR TRACKING"}</p><h2>{tab === "housekeeping" ? "Housekeeping tasks" : "Maintenance requests"}</h2></div><div className="operations-tools"><label className="operations-search"><span>⌕</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tab === "housekeeping" ? "Find room, task, staff" : "Find room, issue, staff"} /></label><select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option>{(tab === "housekeeping" ? taskStatuses : maintenanceStatuses).map((status) => <option key={status} value={status}>{titleCase(status)}</option>)}</select>{(tab === "housekeeping" ? data.canManageHousekeeping : data.canManageMaintenance) && <button className="operations-primary" data-tour="operations-create" type="button" onClick={() => setModal(tab === "housekeeping" ? "task" : "maintenance")}>＋ {tab === "housekeeping" ? "NEW TASK" : "REPORT ISSUE"}</button>}</div></div>
        {loading ? <div className="operations-empty"><span className="admin-spinner" />Loading operational records…</div> : tab === "housekeeping" ? visibleTasks.length ? <div className="operations-table-wrap"><table className="operations-table"><thead><tr><th>ROOM</th><th>TASK</th><th>PRIORITY</th><th>ASSIGNEE</th><th>SCHEDULE</th><th>STATUS</th>{data.canManageHousekeeping && <th>ACTION</th>}</tr></thead><tbody>{visibleTasks.map((task) => { const draft = taskDrafts[task.id] ?? { status: task.status, assignedStaffId: task.assignedStaffId ?? "" }; return <tr key={task.id}><td><b>{task.roomNumber}</b><small>{task.roomTypeName}</small></td><td><b>{titleCase(task.taskType)}</b><small>{task.notes || "No task notes"}</small></td><td><span className={`operation-priority priority-${task.priority}`}>{task.priority}</span></td><td>{task.assignedFirstName ? `${task.assignedFirstName} ${task.assignedLastName ?? ""}` : <span className="operation-muted">Unassigned</span>}</td><td>{dateTime(task.scheduledFor)}</td><td><span className={`operation-status operation-${task.status}`}>{titleCase(task.status)}</span></td>{data.canManageHousekeeping && <td><div className="operation-row-actions"><select aria-label={`Assign ${task.roomNumber} task`} value={draft.assignedStaffId} onChange={(event) => setTaskDrafts({ ...taskDrafts, [task.id]: { ...draft, assignedStaffId: event.target.value, status: event.target.value && draft.status === "open" ? "assigned" : draft.status } })}><option value="">Unassigned</option>{staffOptions}</select><select aria-label={`Set ${task.roomNumber} task status`} value={draft.status} onChange={(event) => setTaskDrafts({ ...taskDrafts, [task.id]: { ...draft, status: event.target.value } })}>{taskStatuses.map((status) => <option key={status} value={status}>{titleCase(status)}</option>)}</select><button type="button" onClick={() => updateTask(task)} disabled={busy}>SAVE</button></div></td>}</tr>; })}</tbody></table></div> : <div className="operations-empty"><span>✧</span><h3>{tasks.length ? "No tasks match these filters" : "No housekeeping tasks yet"}</h3><p>Create room cleaning, inspection, or linen change tasks and assign them to active staff.</p></div> : visibleMaintenance.length ? <div className="operations-table-wrap"><table className="operations-table"><thead><tr><th>LOCATION</th><th>ISSUE</th><th>PRIORITY</th><th>ASSIGNEE</th><th>REPORTED</th><th>STATUS</th>{data.canManageMaintenance && <th>ACTION</th>}</tr></thead><tbody>{visibleMaintenance.map((request) => { const draft = maintenanceDrafts[request.id] ?? { status: request.status, assignedStaffId: request.assignedStaffId ?? "", resolutionNotes: request.resolutionNotes ?? "" }; return <tr key={request.id}><td><b>{request.roomNumber ? `Room ${request.roomNumber}` : request.locationDescription}</b><small>{request.roomNumber ? request.locationDescription : "Hotel area"}</small></td><td><b>{titleCase(request.category)}</b><small>{request.description}</small></td><td><span className={`operation-priority priority-${request.priority}`}>{request.priority}</span></td><td>{request.assignedFirstName ? `${request.assignedFirstName} ${request.assignedLastName ?? ""}` : <span className="operation-muted">Unassigned</span>}</td><td>{dateTime(request.reportedAt)}</td><td><span className={`operation-status operation-${request.status}`}>{titleCase(request.status)}</span></td>{data.canManageMaintenance && <td><div className="operation-row-actions"><select aria-label={`Assign maintenance at ${request.locationDescription}`} value={draft.assignedStaffId} onChange={(event) => setMaintenanceDrafts({ ...maintenanceDrafts, [request.id]: { ...draft, assignedStaffId: event.target.value, status: event.target.value && draft.status === "open" ? "assigned" : draft.status } })}><option value="">Unassigned</option>{staffOptions}</select><select aria-label={`Set maintenance status for ${request.locationDescription}`} value={draft.status} onChange={(event) => setMaintenanceDrafts({ ...maintenanceDrafts, [request.id]: { ...draft, status: event.target.value } })}>{maintenanceStatuses.map((status) => <option key={status} value={status}>{titleCase(status)}</option>)}</select><button type="button" onClick={() => updateMaintenance(request)} disabled={busy}>SAVE</button></div><textarea className="operation-resolution-input" aria-label="Resolution note" placeholder="Resolution note (optional)" value={draft.resolutionNotes} onChange={(event) => setMaintenanceDrafts({ ...maintenanceDrafts, [request.id]: { ...draft, resolutionNotes: event.target.value } })} /></td>}</tr>; })}</tbody></table></div> : <div className="operations-empty"><span>⚒</span><h3>{maintenance.length ? "No requests match these filters" : "No maintenance requests yet"}</h3><p>Log room or property issues here so the maintenance team can prioritize and resolve them.</p></div>}
      </section><footer className="operations-foot"><span>REGAL EMPIRE · HOTEL OPERATIONS</span><span>Signed in as {user.email}</span></footer>
    </section>
    {modal && <div className="operations-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setModal(null); }}><section className="operations-modal" role="dialog" aria-modal="true" aria-labelledby="operations-modal-title"><button type="button" className="operations-modal-close" onClick={() => setModal(null)} disabled={busy} aria-label="Close">×</button><p className="admin-eyebrow">{modal === "task" ? "HOUSEKEEPING" : "MAINTENANCE"}</p><h2 id="operations-modal-title">{modal === "task" ? "Create a room task" : "Report a maintenance issue"}</h2>{modal === "task" ? <form className="operations-form" onSubmit={createTask}><label>ROOM<select value={taskForm.roomId} onChange={(event) => setTaskForm({ ...taskForm, roomId: event.target.value })} required><option value="">Select room</option>{(data.rooms ?? []).map((room) => <option key={room.id} value={room.id}>Room {room.roomNumber} · {room.roomTypeName}</option>)}</select></label><div className="operations-form-pair"><label>TASK TYPE<select value={taskForm.taskType} onChange={(event) => setTaskForm({ ...taskForm, taskType: event.target.value })}>{taskTypes.map((type) => <option key={type} value={type}>{titleCase(type)}</option>)}</select></label><label>PRIORITY<select value={taskForm.priority} onChange={(event) => setTaskForm({ ...taskForm, priority: event.target.value })}>{priorities.map((priority) => <option key={priority} value={priority}>{titleCase(priority)}</option>)}</select></label></div><label>ASSIGN TO<select value={taskForm.assignedStaffId} onChange={(event) => setTaskForm({ ...taskForm, assignedStaffId: event.target.value })}><option value="">Leave unassigned</option>{staffOptions}</select></label><label>SCHEDULE FOR<input type="datetime-local" value={taskForm.scheduledFor} onChange={(event) => setTaskForm({ ...taskForm, scheduledFor: event.target.value })} /></label><label>NOTES<textarea value={taskForm.notes} onChange={(event) => setTaskForm({ ...taskForm, notes: event.target.value })} maxLength={4000} rows={3} placeholder="Instructions for the assigned staff member" /></label><button type="submit" className="operations-primary" disabled={busy}>{busy ? "SAVING…" : "CREATE TASK"}</button></form> : <form className="operations-form" onSubmit={createMaintenance}><label>ROOM (OPTIONAL)<select value={maintenanceForm.roomId} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, roomId: event.target.value, locationDescription: event.target.value ? `Room ${(data.rooms ?? []).find((room) => room.id === event.target.value)?.roomNumber ?? ""}` : maintenanceForm.locationDescription })}><option value="">Hotel area / shared facility</option>{(data.rooms ?? []).map((room) => <option key={room.id} value={room.id}>Room {room.roomNumber} · {room.roomTypeName}</option>)}</select></label><label>LOCATION<input value={maintenanceForm.locationDescription} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, locationDescription: event.target.value })} required maxLength={180} placeholder="e.g. Room 204 bathroom or pool pump room" /></label><div className="operations-form-pair"><label>CATEGORY<input value={maintenanceForm.category} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, category: event.target.value })} required maxLength={40} placeholder="Plumbing, electrical…" /></label><label>PRIORITY<select value={maintenanceForm.priority} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, priority: event.target.value })}>{priorities.map((priority) => <option key={priority} value={priority}>{titleCase(priority)}</option>)}</select></label></div><label>DESCRIBE THE ISSUE<textarea value={maintenanceForm.description} onChange={(event) => setMaintenanceForm({ ...maintenanceForm, description: event.target.value })} required minLength={5} maxLength={5000} rows={4} /></label><button type="submit" className="operations-primary" disabled={busy}>{busy ? "SUBMITTING…" : "SUBMIT REQUEST"}</button></form>}</section></div>}
  </main>;
}
