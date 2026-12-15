import { ChangeEvent, FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-site-settings.css";
import "./admin-site-logo.css";

type Profile = { name: string; slug: string; description: string; addressLine1: string; addressLine2: string | null; city: string; region: string; postalCode: string | null; countryCode: string; timezone: string; currencyCode: string; email: string | null; phone: string | null; websiteUrl: string | null; logoUrl: string | null };
type SiteLinkKey = "maps" | "mapEmbed" | "facebook" | "instagram" | "tiktok" | "privacy" | "cancellation" | "terms" | "refunds";
type SiteLinks = Record<SiteLinkKey, string>;
type Media = { id: string; mediaType: "hero" | "gallery"; url: string; altText: string; sortOrder: number; isActive: boolean };
type Appearance = { accentColor: string; darkColor: string; seasonalDecorationsEnabled: boolean; seasonalTheme: "christmas" | "easter" | "salah" | "valentines" | "halloween" };
type SettingsResponse = { profile?: Profile; links?: Partial<SiteLinks>; appearance?: Partial<Appearance>; settingsUpdatedAt?: string | null; media?: Media[]; error?: string };
type UploadKind = "hero" | "gallery";

const emptyProfile: Profile = { name: siteConfig.hotel.name, slug: "regal-empire-luxury-hotel", description: "", addressLine1: "", addressLine2: "", city: "", region: "", postalCode: "", countryCode: "NG", timezone: "Africa/Lagos", currencyCode: "NGN", email: siteConfig.hotel.email, phone: siteConfig.hotel.primaryPhone, websiteUrl: siteConfig.siteUrl, logoUrl: "" };
const emptyLinks: SiteLinks = { maps: siteConfig.links.maps, mapEmbed: siteConfig.links.mapEmbed, facebook: siteConfig.links.facebook, instagram: siteConfig.links.instagram, tiktok: siteConfig.links.tiktok, privacy: siteConfig.links.privacy, cancellation: siteConfig.links.cancellation, terms: siteConfig.links.terms, refunds: siteConfig.links.refunds };
const defaultAppearance: Appearance = { accentColor: "#b99a5e", darkColor: "#080808", seasonalDecorationsEnabled: false, seasonalTheme: "christmas" };
const labels: Record<SiteLinkKey, string> = { maps: "Directions link", mapEmbed: "Map embed URL", facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", privacy: "Privacy policy", cancellation: "Cancellation policy", terms: "Terms and conditions", refunds: "Refund policy" };

export default function AdminSiteSettings({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [profile, setProfile] = useState<Profile>(emptyProfile);
  const [links, setLinks] = useState<SiteLinks>(emptyLinks);
  const [media, setMedia] = useState<Media[]>([]);
  const [tab, setTab] = useState<"profile" | "links" | "appearance" | "media">("profile");
  const [appearance, setAppearance] = useState<Appearance>(defaultAppearance);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadKind, setUploadKind] = useState<UploadKind>("gallery");
  const [uploadAlt, setUploadAlt] = useState("");

  async function load() {
    setLoading(true); setError("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/site-settings`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as SettingsResponse;
      if (!response.ok) throw new Error(result.error ?? "Site settings could not be loaded.");
      if (result.profile) setProfile({ ...emptyProfile, ...result.profile });
      if (result.links && typeof result.links === "object") setLinks({ ...emptyLinks, ...result.links });
      setAppearance({ ...defaultAppearance, ...result.appearance });
      setMedia(result.media ?? []);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Site settings could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/site-settings`, { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile, links, appearance }) });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Site settings could not be saved.");
      setNotice(result.message ?? "Settings saved.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Site settings could not be saved."); }
    finally { setBusy(false); }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
    if (!file) return;
    const isVideo = uploadKind === "hero" && ["video/mp4", "video/webm"].includes(file.type);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) && !isVideo) { setError(uploadKind === "hero" ? "Choose an MP4, WebM, JPEG, PNG, or WebP file." : "Choose a JPEG, PNG, or WebP image."); return; }
    if (file.size > (isVideo ? 90 * 1024 * 1024 : 8 * 1024 * 1024)) { setError(isVideo ? "Hero videos must be under 90 MB." : "Images must be 8 MB or smaller."); return; }
    setUploading(true); setError(""); setNotice("");
    try {
      const uploadResponse = await fetch(`${siteConfig.apiBaseUrl}/admin/media/site`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": file.type }, body: file });
      const uploaded = await uploadResponse.json() as { imageUrl?: string; error?: string };
      if (!uploadResponse.ok || !uploaded.imageUrl) throw new Error(uploaded.error ?? "Image upload failed.");
      const saveResponse = await fetch(`${siteConfig.apiBaseUrl}/admin/site-media`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaType: uploadKind, url: uploaded.imageUrl, altText: uploadAlt.trim(), sortOrder: media.filter((item) => item.mediaType === uploadKind).length }) });
      const saved = await saveResponse.json() as { error?: string; message?: string };
      if (!saveResponse.ok) throw new Error(saved.error ?? "Image metadata could not be saved.");
      setUploadAlt(""); setNotice(saved.message ?? "Image added."); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Image upload failed."); }
    finally { setUploading(false); }
  }

  async function uploadLogo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) { setError("Choose a JPEG, PNG, or WebP logo image."); return; }
    if (file.size > 8 * 1024 * 1024) { setError("Logo images must be 8 MB or smaller."); return; }
    setUploading(true); setError(""); setNotice("");
    try {
      const uploadResponse = await fetch(`${siteConfig.apiBaseUrl}/admin/media/site`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": file.type }, body: file });
      const uploaded = await uploadResponse.json() as { imageUrl?: string; error?: string };
      if (!uploadResponse.ok || !uploaded.imageUrl) throw new Error(uploaded.error ?? "Logo upload failed.");
      const updatedProfile = { ...profile, logoUrl: uploaded.imageUrl };
      setProfile(updatedProfile);
      const saveResponse = await fetch(`${siteConfig.apiBaseUrl}/admin/site-settings`, { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: updatedProfile, links, appearance }) });
      const saved = await saveResponse.json() as { error?: string; message?: string };
      if (!saveResponse.ok) throw new Error(saved.error ?? "The uploaded logo could not be saved to the hotel profile.");
      setNotice("Hotel logo updated and published.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Logo upload failed."); }
    finally { setUploading(false); }
  }

  async function removeMedia(item: Media) {
    if (!window.confirm("Remove this image from site media?")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/site-media/${item.id}`, { method: "DELETE", credentials: "same-origin" });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Image could not be removed.");
      setNotice(result.message ?? "Image removed."); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Image could not be removed."); }
    finally { setBusy(false); }
  }

  return <main className="admin-shell">
    <header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><a href="/admin/">Dashboard</a><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header><AdminMenuBar user={user} />
    <section className="site-settings-page"><a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a><div className="site-settings-heading"><div><p className="admin-eyebrow">HOTEL MANAGEMENT · PUBLIC INFORMATION</p><h1>Site settings</h1><p>Keep the hotel profile, contact details, public links, and website imagery up to date.</p></div><a className="inventory-secondary-button" href="/" target="_blank" rel="noreferrer">VIEW PUBLIC WEBSITE ↗</a></div>
      {error && <div className="site-settings-alert" role="alert">{error}<button type="button" onClick={() => void load()}>RETRY</button></div>}{notice && <div className="site-settings-notice" role="status">{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss">×</button></div>}
      <section className="site-settings-card" data-tour="settings-editor"><div className="site-settings-tabs" data-tour="settings-tabs" role="tablist" aria-label="Site settings sections"><button type="button" role="tab" aria-selected={tab === "profile"} className={tab === "profile" ? "active" : ""} onClick={() => setTab("profile")}>Hotel profile</button><button type="button" role="tab" aria-selected={tab === "links"} className={tab === "links" ? "active" : ""} onClick={() => setTab("links")}>Public links</button><button type="button" role="tab" aria-selected={tab === "appearance"} className={tab === "appearance" ? "active" : ""} onClick={() => setTab("appearance")}>Appearance</button><button type="button" role="tab" aria-selected={tab === "media"} className={tab === "media" ? "active" : ""} onClick={() => setTab("media")}>Media <span>{media.length}</span></button></div>
        {loading ? <div className="site-settings-loading"><span className="admin-spinner" />Loading settings…</div> : tab === "media" ? <div className="site-media-panel"><div className="site-settings-section-heading"><div><p className="admin-eyebrow">IMAGE &amp; VIDEO LIBRARY</p><h2>Hero and gallery media</h2><p>Hero videos accept MP4 or WebM up to 90 MB. Images accept JPEG, PNG, or WebP up to 8 MB.</p></div></div><div className="site-media-upload"><label>MEDIA CATEGORY<select value={uploadKind} onChange={(event) => setUploadKind(event.target.value as UploadKind)}><option value="hero">Homepage hero</option><option value="gallery">Photo gallery</option></select></label><label>DESCRIPTION<input value={uploadAlt} onChange={(event) => setUploadAlt(event.target.value)} maxLength={500} placeholder="Describe the media for accessibility" /></label><label className="site-media-upload-button">{uploading ? "UPLOADING…" : "＋ UPLOAD MEDIA"}<input type="file" accept={uploadKind === "hero" ? "image/jpeg,image/png,image/webp,video/mp4,video/webm" : "image/jpeg,image/png,image/webp"} onChange={(event) => void upload(event)} disabled={uploading} /></label></div><div className="site-media-grid">{media.length ? media.map((item) => <article key={item.id} className="site-media-item">{/\.(?:mp4|webm)(?:\?|$)/i.test(item.url) ? <video src={item.url.startsWith("/") ? `${siteConfig.apiBaseUrl.replace(/\/api$/, "")}${item.url}` : item.url} controls muted playsInline /> : <img src={item.url.startsWith("/") ? `${siteConfig.apiBaseUrl.replace(/\/api$/, "")}${item.url}` : item.url} alt={item.altText} />}<div><span>{item.mediaType} · #{item.sortOrder + 1}</span><b>{item.altText || "Description not set"}</b><button type="button" onClick={() => void removeMedia(item)} disabled={busy}>REMOVE MEDIA</button></div></article>) : <div className="site-media-empty">No custom hotel media has been uploaded yet.</div>}</div></div> : <form className="site-settings-form" onSubmit={save}><div className="site-settings-section-heading"><div><p className="admin-eyebrow">{tab === "profile" ? "HOTEL IDENTITY" : tab === "links" ? "NAVIGATION & SOCIAL" : "SITE COLORS & SEASONAL DECOR"}</p><h2>{tab === "profile" ? "Hotel profile" : tab === "links" ? "Public website links" : "Appearance controls"}</h2><p>{tab === "profile" ? "These details describe the single hotel across the platform." : tab === "links" ? "These links are used in the public navigation, contact area, and footer." : "Choose the site’s main colors and activate a seasonal decorative style."}</p></div><span className="site-settings-saved-mark">● SAVED TO HOTEL DATABASE</span></div>
          {tab === "appearance" ? <div className="site-appearance-controls"><div className="site-color-control"><label>ACCENT COLOR<input type="color" value={appearance.accentColor} onChange={(event) => setAppearance({ ...appearance, accentColor: event.target.value })} /></label><span>{appearance.accentColor.toUpperCase()}</span></div><div className="site-color-control"><label>HEADER &amp; FOOTER COLOR<input type="color" value={appearance.darkColor} onChange={(event) => setAppearance({ ...appearance, darkColor: event.target.value })} /></label><span>{appearance.darkColor.toUpperCase()}</span></div><div className="site-seasonal-control"><div><b>Seasonal decorations</b><small>Show festive lights, ornaments, and holiday details across the public site.</small></div><label className="site-toggle"><input type="checkbox" checked={appearance.seasonalDecorationsEnabled} onChange={(event) => setAppearance({ ...appearance, seasonalDecorationsEnabled: event.target.checked })} /><span /></label></div><label className="site-season-select">SEASON<select value={appearance.seasonalTheme} onChange={(event) => setAppearance({ ...appearance, seasonalTheme: event.target.value as Appearance["seasonalTheme"] })}><option value="christmas">Christmas · trees &amp; lights</option><option value="easter">Easter · eggs &amp; spring flowers</option><option value="salah">Salah / Eid · moon &amp; lanterns</option><option value="valentines">Valentine’s · hearts &amp; roses</option><option value="halloween">Halloween · masks &amp; pumpkins</option></select></label><div className="site-appearance-preview" style={{ "--preview-accent": appearance.accentColor, "--preview-dark": appearance.darkColor } as React.CSSProperties}><span>LIVE PREVIEW · {appearance.seasonalTheme.toUpperCase()}</span><b>Regal Empire</b><div className={`seasonal-preview-icons seasonal-${appearance.seasonalTheme}`}>{(appearance.seasonalTheme === "christmas" ? ["🎄", "💡", "✨", "❤️", "🎄"] : appearance.seasonalTheme === "easter" ? ["🐰", "🥚", "🌷", "🐣", "✿"] : appearance.seasonalTheme === "salah" ? ["🌙", "🏮", "✨", "🕌", "🏮"] : appearance.seasonalTheme === "valentines" ? ["❤️", "🌹", "💌", "💕", "🌹"] : ["🎭", "🎃", "🕸️", "🦇", "🎭"]).map((icon, index) => <span key={`${icon}-${index}`}>{icon}</span>)}</div><button type="button">BOOK A STAY</button></div></div> : tab === "profile" ? <><div className="site-settings-field-grid"><label>HOTEL NAME<input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} required maxLength={160} /></label><label>PUBLIC SLUG<input value={profile.slug} onChange={(event) => setProfile({ ...profile, slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} required maxLength={180} /><small>Used as the hotel’s identifier; changing it does not change page URLs.</small></label><label>EMAIL ADDRESS<input type="email" value={profile.email ?? ""} onChange={(event) => setProfile({ ...profile, email: event.target.value })} maxLength={254} /></label><label>PRIMARY PHONE<input type="tel" value={profile.phone ?? ""} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} maxLength={32} /></label><label>ADDRESS LINE 1<input value={profile.addressLine1} onChange={(event) => setProfile({ ...profile, addressLine1: event.target.value })} required maxLength={200} /></label><label>ADDRESS LINE 2<input value={profile.addressLine2 ?? ""} onChange={(event) => setProfile({ ...profile, addressLine2: event.target.value })} maxLength={200} /></label><label>CITY<input value={profile.city} onChange={(event) => setProfile({ ...profile, city: event.target.value })} required maxLength={120} /></label><label>STATE / REGION<input value={profile.region} onChange={(event) => setProfile({ ...profile, region: event.target.value })} required maxLength={120} /></label><label>POSTAL CODE<input value={profile.postalCode ?? ""} onChange={(event) => setProfile({ ...profile, postalCode: event.target.value })} maxLength={20} /></label><label>COUNTRY CODE<input value={profile.countryCode} onChange={(event) => setProfile({ ...profile, countryCode: event.target.value.toUpperCase() })} required minLength={2} maxLength={2} /></label><label>TIME ZONE<input value={profile.timezone} onChange={(event) => setProfile({ ...profile, timezone: event.target.value })} required maxLength={64} /></label><label>CURRENCY CODE<input value={profile.currencyCode} onChange={(event) => setProfile({ ...profile, currencyCode: event.target.value.toUpperCase() })} required minLength={3} maxLength={3} /></label><label>WEBSITE URL<input type="url" value={profile.websiteUrl ?? ""} onChange={(event) => setProfile({ ...profile, websiteUrl: event.target.value })} placeholder="https://example.com" /></label><label>LOGO IMAGE URL<input type="text" value={profile.logoUrl ?? ""} onChange={(event) => setProfile({ ...profile, logoUrl: event.target.value })} placeholder="https://…" /></label></div><label className="site-settings-full-field">HOTEL DESCRIPTION<textarea value={profile.description} onChange={(event) => setProfile({ ...profile, description: event.target.value })} rows={5} maxLength={8000} /></label></> : <div className="site-settings-field-grid">{(Object.keys(labels) as SiteLinkKey[]).map((key) => <label key={key}>{labels[key].toUpperCase()}<input type="url" value={links[key]} onChange={(event) => setLinks({ ...links, [key]: event.target.value })} placeholder="https://…" /></label>)}</div>}
          {tab === "profile" && <section className="site-logo-editor"><div><p className="admin-eyebrow">BRAND IDENTITY</p><h3>Hotel logo</h3><p>Upload a transparent PNG or a crisp WebP/JPEG logo. This replaces the current logo across the public website.</p></div><div className="site-logo-preview"><img src={profile.logoUrl ? (profile.logoUrl.startsWith("/") ? `${siteConfig.apiBaseUrl.replace(/\/api$/, "")}${profile.logoUrl}` : profile.logoUrl) : siteConfig.hotel.logoUrl} alt="Hotel logo preview" /><span>{profile.logoUrl ? "CURRENT LOGO" : "DEFAULT LOGO"}</span></div><label className="site-media-upload-button site-logo-upload">{uploading ? "UPLOADING LOGO…" : "＋ CHANGE LOGO"}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadLogo(event)} disabled={uploading || busy} /></label></section>}
          <div className="site-settings-form-footer"><span>Changes are saved to this hotel’s profile and site settings.</span><button type="submit" className="site-settings-save" data-tour="settings-save" disabled={busy}>{busy ? "SAVING…" : "SAVE SETTINGS"}<span>↗</span></button></div>
        </form>}
      </section><footer className="site-settings-foot"><span>REGAL EMPIRE · SITE CONFIGURATION</span><span>Signed in as {user.email}</span></footer>
    </section>
  </main>;
}
