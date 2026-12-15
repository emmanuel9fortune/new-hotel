import { FormEvent, useEffect, useState } from "react";
import { siteConfig } from "./config";
import { paymentProviderBrand } from "./paymentProviderBrand";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-payment-gateways.css";

type ProviderCode = "paystack" | "flutterwave" | "globalpay" | "monnify";
type Gateway = { id: string; providerCode: ProviderCode; environment: "test" | "live"; isEnabled: boolean; credentialStatus: string; hasSecret: boolean; hasApiKey: boolean; contractCode: string | null; updatedAt: string };
type GatewayForm = { environment: "test" | "live"; isEnabled: boolean; apiKey: string; secretKey: string; contractCode: string };
const providers: Array<{ code: ProviderCode; name: string; note: string }> = [
  { code: "paystack", name: "Paystack", note: "Secret key is required. Keys are encrypted before storage." },
  { code: "flutterwave", name: "Flutterwave", note: "Secret key is required. Keys are encrypted before storage." },
  { code: "globalpay", name: "GlobalPay", note: "API key is required and encrypted before storage." },
  { code: "monnify", name: "Monnify", note: "API key, secret key, and contract code are required; keys are encrypted before storage." },
];
const emptyForm = (): GatewayForm => ({ environment: "test", isEnabled: false, apiKey: "", secretKey: "", contractCode: "" });

export default function AdminPaymentGateways({ user, onSignOut }: { user: AdminSessionUser; onSignOut: () => void }) {
  const [gateways, setGateways] = useState<Gateway[]>([]);
  const [forms, setForms] = useState<Record<ProviderCode, GatewayForm>>({ paystack: emptyForm(), flutterwave: emptyForm(), globalpay: emptyForm(), monnify: emptyForm() });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<ProviderCode | null>(null);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Record<ProviderCode, string>>({ paystack: "", flutterwave: "", globalpay: "", monnify: "" });

  async function load() {
    setLoading(true);
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/payment-gateways`, { credentials: "same-origin", cache: "no-store" });
      const result = await response.json() as { gateways?: Gateway[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Gateway settings could not be loaded.");
      setGateways(result.gateways ?? []);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gateway settings could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function updateForm(provider: ProviderCode, values: Partial<GatewayForm>) {
    setForms((current) => ({ ...current, [provider]: { ...current[provider], ...values } }));
    setErrors((current) => ({ ...current, [provider]: "" }));
  }

  async function save(event: FormEvent<HTMLFormElement>, provider: ProviderCode) {
    event.preventDefault();
    setSaving(provider); setErrors((current) => ({ ...current, [provider]: "" })); setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/payment-gateways/${provider}`, {
        method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(forms[provider]),
      });
      const result = await response.json() as { gateway?: Gateway; error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Gateway settings could not be saved.");
      setMessage(result.message ?? `${providers.find((item) => item.code === provider)?.name} settings saved.`);
      setForms((current) => ({ ...current, [provider]: { ...current[provider], secretKey: "", apiKey: "" } }));
      await load();
    } catch (error) { setErrors((current) => ({ ...current, [provider]: error instanceof Error ? error.message : "Gateway settings could not be saved." })); }
    finally { setSaving(null); }
  }

  async function setGatewayEnabled(provider: ProviderCode, isEnabled: boolean) {
    const environment = forms[provider].environment;
    const previousEnabled = gateways.find((gateway) => gateway.providerCode === provider && gateway.environment === environment)?.isEnabled ?? false;
    setForms((current) => ({ ...current, [provider]: { ...current[provider], isEnabled } }));
    setSaving(provider); setErrors((current) => ({ ...current, [provider]: "" })); setMessage("");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/admin/payment-gateways/${provider}`, {
        method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          environment,
          isEnabled,
          ...(isEnabled ? { apiKey: forms[provider].apiKey, secretKey: forms[provider].secretKey, contractCode: forms[provider].contractCode } : {}),
        }),
      });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? `Gateway could not be ${isEnabled ? "enabled" : "disabled"}.`);
      setForms((current) => ({ ...current, [provider]: { ...current[provider], isEnabled, apiKey: "", secretKey: "" } }));
      setMessage(result.message ?? `${providers.find((item) => item.code === provider)?.name} ${isEnabled ? "enabled" : "disabled"} for ${environment}.`);
      await load();
    } catch (error) {
      setForms((current) => ({ ...current, [provider]: { ...current[provider], isEnabled: previousEnabled } }));
      setErrors((current) => ({ ...current, [provider]: error instanceof Error ? error.message : `Gateway could not be ${isEnabled ? "enabled" : "disabled"}.` }));
    }
    finally { setSaving(null); }
  }

  return <main className="admin-shell">
    <header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt="" /><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0, 1)}{user.lastName.slice(0, 1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator ? "SUPER ADMINISTRATOR" : user.roles.join(" · ").replaceAll("_", " ").toUpperCase()}</small></span><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header><AdminMenuBar user={user} />
    <section className="gateway-admin-page"><a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a><div className="gateway-admin-heading"><p className="admin-eyebrow">HOTEL FINANCE · SECURE SETTINGS</p><h1>Payment gateways</h1><p>Enable hotel payment providers for online checkout. Secret keys are encrypted at rest and never shown after saving.</p></div>
      {message && <p className="gateway-admin-message" role="status">{message}<button type="button" onClick={() => setMessage("")}>×</button></p>}
      {loading ? <div className="inventory-empty"><h3>Loading secure gateway settings…</h3></div> : <div className="gateway-admin-grid">{providers.map((provider) => {
        const form = forms[provider.code];
        const stored = gateways.filter((gateway) => gateway.providerCode === provider.code);
        const current = stored.find((gateway) => gateway.environment === form.environment);
        return <article className={`gateway-admin-card gateway-${provider.code}`} data-tour="gateway-card" key={provider.code}><div className="gateway-admin-card-heading"><span className="gateway-letter"><img src={paymentProviderBrand[provider.code].logo} alt={`${provider.name} logo`} /></span><div><h2>{provider.name}</h2><p>{provider.note}</p></div><span className={`gateway-live-status${current?.isEnabled ? " enabled" : ""}`}>{current?.isEnabled ? "ENABLED" : "DISABLED"}</span></div>
          <form className="gateway-admin-form" data-tour="gateway-credentials" onSubmit={(event) => void save(event, provider.code)}><label>ENVIRONMENT<select value={form.environment} onChange={(event) => updateForm(provider.code, { environment: event.target.value as "test" | "live", isEnabled: gateways.find((gateway) => gateway.providerCode === provider.code && gateway.environment === event.target.value)?.isEnabled ?? false })}><option value="test">Test / sandbox</option><option value="live">Live</option></select></label>
            {["globalpay", "monnify"].includes(provider.code) && <label>API KEY<input type="password" autoComplete="new-password" value={form.apiKey} onChange={(event) => updateForm(provider.code, { apiKey: event.target.value })} placeholder={current?.hasApiKey ? "Saved securely · enter only to replace" : "Enter API key"} /></label>}
            {provider.code === "monnify" && <label>CONTRACT CODE<input value={form.contractCode || current?.contractCode || ""} onChange={(event) => updateForm(provider.code, { contractCode: event.target.value })} placeholder="Enter contract code" maxLength={80} /></label>}
            {provider.code !== "globalpay" && <label>SECRET KEY<input type="password" autoComplete="new-password" value={form.secretKey} onChange={(event) => updateForm(provider.code, { secretKey: event.target.value })} placeholder={current?.hasSecret ? "Saved securely · enter only to rotate" : "Enter secret key"} /></label>}
            <label className="gateway-enable-toggle"><span className="gateway-enable-copy"><b>{form.isEnabled ? "Enabled for guest checkout" : "Disabled for guest checkout"}</b><small>{saving === provider.code ? "Updating gateway…" : "Switch on or off to update immediately"}</small></span><input className="gateway-switch" data-tour="gateway-switch" type="checkbox" role="switch" aria-label={`${form.isEnabled ? "Disable" : "Enable"} ${provider.name} for ${form.environment}`} checked={form.isEnabled} disabled={saving === provider.code} onChange={(event) => void setGatewayEnabled(provider.code, event.target.checked)} /></label>
            {errors[provider.code] && <p className="gateway-admin-error" role="alert">{errors[provider.code]}</p>}
            <button type="submit" className="inventory-primary-button" data-tour="gateway-save" disabled={saving === provider.code}>{saving === provider.code ? "SAVING SECURE SETTINGS…" : "SAVE GATEWAY SETTINGS"}</button>
          </form>
        </article>;
      })}</div>}
      <footer className="gateway-admin-foot"><span>Only providers marked enabled and configured appear as selectable payment options on checkout.</span><div><a href="/admin/refunds/">REFUND MANAGEMENT ↗</a><a href="/admin/bookings/">FRONT DESK RESERVATIONS ↗</a></div></footer>
    </section>
  </main>;
}
