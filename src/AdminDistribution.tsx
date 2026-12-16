import { useEffect, useMemo, useState } from "react";
import { siteConfig } from "./config";
import type { AdminSessionUser } from "./AdminInventory";
import AdminMenuBar from "./AdminMenuBar";
import "./admin-distribution.css";

type Connection = { id:string; providerCode:string; environment:"test"|"production"; status:string; pmsCode:string|null; hotelCode:string|null; restBaseUrl:string|null; soapEndpoint:string|null; currencyCode:string; pricingModel:"PDP"|"OBP"; hasCredentials:boolean; lastTestedAt:string|null; lastTestStatus:string|null; lastError:string|null; updatedAt:string };
type Channel = { id:string; connectionId:string; channelCode:string; displayName:string; externalPropertyId:string|null; setupStatus:"not_started"|"pending_external"|"ready"|"paused"|"error"; notes:string|null; lastSyncAt:string|null; lastSyncStatus:string|null };
type RoomMapping = { id:string; connectionId:string; externalRoomTypeCode:string; externalRatePlanCode:string; externalRoomTypeName:string; externalRatePlanName:string; roomTypeId:string|null; ratePlanId:string|null; isActive:boolean; lastSyncedAt:string|null };
type LocalRoomType = { id:string; name:string; maxOccupancy:number };
type LocalRatePlan = { id:string; name:string; code:string };
type SyncEvent = { id:string; connectionId:string; direction:string; eventType:string; status:string; externalReference:string|null; traceToken:string|null; httpStatus:number|null; summary:string; createdAt:string };
type Data = { connections:Connection[]; channels:Channel[]; mappings:RoomMapping[]; events:SyncEvent[]; roomTypes:LocalRoomType[]; ratePlans:LocalRatePlan[]; canManage:boolean; error?:string };
type Form = { environment:"test"|"production"; pmsCode:string; hotelCode:string; restBaseUrl:string; soapEndpoint:string; currencyCode:string; pricingModel:"PDP"|"OBP"; username:string; password:string };
const blankForm = (environment:"test"|"production"="test"):Form => ({ environment, pmsCode:environment==="test"?"PMSXTEST":"", hotelCode:environment==="test"?"PMSXTEST1":"", restBaseUrl:"", soapEndpoint:"", currencyCode:"NGN", pricingModel:"PDP", username:"", password:"" });
const channelPath = (code:string) => code === "booking_com" ? "https://admin.booking.com/" : "https://apps.expediapartnercentral.com/";
const localDateTime = (value:string) => new Intl.DateTimeFormat("en-NG", { dateStyle:"medium", timeStyle:"short", timeZone:"Africa/Lagos" }).format(new Date(value));

export default function AdminDistribution({ user, onSignOut, embedded = false }: { user:AdminSessionUser; onSignOut:()=>void; embedded?:boolean }) {
  const [data,setData]=useState<Data>({connections:[],channels:[],mappings:[],events:[],roomTypes:[],ratePlans:[],canManage:false});
  const [environment,setEnvironment]=useState<"test"|"production">("test");
  const [form,setForm]=useState<Form>(blankForm());
  const [mappingDrafts,setMappingDrafts]=useState<Record<string,{roomTypeId:string;ratePlanId:string}>>({});
  const [channelDrafts,setChannelDrafts]=useState<Record<string,{externalPropertyId:string;setupStatus:Channel["setupStatus"];notes:string}>>({});
  const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(""); const [error,setError]=useState(""); const [notice,setNotice]=useState("");
  const canManage=user.isSuperAdministrator||user.permissions.includes("distribution.manage");
  const connection=useMemo(()=>data.connections.find((row)=>row.providerCode==="siteminder_pmsxchange"&&row.environment===environment)??null,[data.connections,environment]);
  const channels=useMemo(()=>data.channels.filter((row)=>row.connectionId===connection?.id),[data.channels,connection]);
  const mappings=useMemo(()=>data.mappings.filter((row)=>row.connectionId===connection?.id),[data.mappings,connection]);
  const events=useMemo(()=>data.events.filter((row)=>row.connectionId===connection?.id),[data.events,connection]);

  async function call(path:string,method="GET",body?:unknown){
    const response=await fetch(`${siteConfig.apiBaseUrl}${path}`,{method,credentials:"same-origin",cache:"no-store",headers:body?{"Content-Type":"application/json"}:undefined,body:body?JSON.stringify(body):undefined});
    const result=await response.json() as Record<string,unknown>&{error?:string};
    if(!response.ok)throw new Error(result.error??"Channel connection request failed.");
    return result;
  }
  async function load(){
    setLoading(true);setError("");
    try{
      const result=await call("/admin/distribution") as Data;setData(result);
      const active=result.connections.find((row)=>row.providerCode==="siteminder_pmsxchange"&&row.environment===environment);
      setForm({environment,pmsCode:active?.pmsCode??(environment==="test"?"PMSXTEST":""),hotelCode:active?.hotelCode??(environment==="test"?"PMSXTEST1":""),restBaseUrl:active?.restBaseUrl??"",soapEndpoint:active?.soapEndpoint??"",currencyCode:active?.currencyCode??"NGN",pricingModel:active?.pricingModel??"PDP",username:"",password:""});
      setMappingDrafts(Object.fromEntries(result.mappings.map((row)=>[row.id,{roomTypeId:row.roomTypeId??"",ratePlanId:row.ratePlanId??""}])));
      setChannelDrafts(Object.fromEntries(result.channels.map((row)=>[row.id,{externalPropertyId:row.externalPropertyId??"",setupStatus:row.setupStatus,notes:row.notes??""}])));
    }catch(reason){setError(reason instanceof Error?reason.message:"Channel connection records are unavailable.");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[environment]);

  async function saveSettings(){
    setSaving("settings");setError("");setNotice("");
    try{const result=await call("/admin/distribution/siteminder","PUT",form) as {message?:string};setNotice(result.message??"Settings saved securely.");setForm((current)=>({...current,username:"",password:""}));await load();}
    catch(reason){setError(reason instanceof Error?reason.message:"Connection settings could not be saved.");}
    finally{setSaving("");}
  }
  async function testConnection(){
    setSaving("test");setError("");setNotice("");
    try{const result=await call("/admin/distribution/siteminder/test","POST",{environment}) as {message?:string};setNotice(result.message??"SiteMinder connection verified.");await load();}
    catch(reason){setError(reason instanceof Error?reason.message:"SiteMinder could not be reached.");await load();}
    finally{setSaving("");}
  }
  async function saveMappings(){
    if(!connection)return;setSaving("mappings");setError("");setNotice("");
    try{const result=await call(`/admin/distribution/siteminder/${connection.id}/mappings`,"PATCH",{mappings:mappings.map((row)=>({id:row.id,roomTypeId:mappingDrafts[row.id]?.roomTypeId||null,ratePlanId:mappingDrafts[row.id]?.ratePlanId||null,isActive:row.isActive}))}) as {message?:string};setNotice(result.message??"Mappings saved.");await load();}
    catch(reason){setError(reason instanceof Error?reason.message:"Room mappings could not be saved.");}
    finally{setSaving("");}
  }
  async function saveChannel(channel:Channel){
    if(!connection)return;const draft=channelDrafts[channel.id]??{externalPropertyId:"",setupStatus:"not_started" as const,notes:""};setSaving(channel.id);setError("");setNotice("");
    try{const result=await call(`/admin/distribution/siteminder/${connection.id}/channels/${channel.channelCode}`,"PATCH",draft) as {message?:string};setNotice(result.message??`${channel.displayName} setup saved.`);await load();}
    catch(reason){setError(reason instanceof Error?reason.message:"Channel setup could not be saved.");}
    finally{setSaving("");}
  }
  const setFormValue=(key:keyof Form,value:string)=>setForm((current)=>({...current,[key]:value}));
  const mappedCount=mappings.filter((row)=>mappingDrafts[row.id]?.roomTypeId&&mappingDrafts[row.id]?.ratePlanId).length;

  return <div className={embedded ? "distribution-embedded" : "admin-shell"}>
    {!embedded&&<><header className="admin-topbar"><a href="/admin/" className="admin-top-brand"><img src={`${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp`} alt=""/><span>REGAL EMPIRE <small>HOTEL OPERATIONS</small></span></a><div className="admin-top-user"><span className="admin-user-avatar">{user.firstName.slice(0,1)}{user.lastName.slice(0,1)}</span><span className="admin-user-name">{user.firstName} {user.lastName}<small>{user.isSuperAdministrator?"SUPER ADMINISTRATOR":user.roles.join(" · ").replaceAll("_"," ").toUpperCase()}</small></span><button type="button" onClick={onSignOut}>Sign out ↗</button></div></header><AdminMenuBar user={user}/></>}
    <section className="distribution-page" aria-busy={loading}>
      {!embedded&&<a className="inventory-back-link" href="/admin/">← STAFF DASHBOARD</a>}
      <header className="distribution-hero"><div><p className="admin-eyebrow">HOTEL DISTRIBUTION · CHANNEL MANAGEMENT</p><h1>Channel connections</h1><p>Connect the PMS to a channel manager, map room and rate plans, and track Booking.com and Expedia setup from one place.</p></div><label>ENVIRONMENT<select value={environment} onChange={(event)=>setEnvironment(event.target.value as "test"|"production")}><option value="test">TEST / SANDBOX</option><option value="production">PRODUCTION</option></select></label></header>
      {error&&<div className="distribution-alert" role="alert">{error}<button type="button" onClick={()=>void load()}>RETRY</button></div>}{notice&&<div className="distribution-notice" role="status">{notice}<button type="button" onClick={()=>setNotice("")}>×</button></div>}
      <div className="distribution-explainer"><span>i</span><p><b>Connection status and OTA activation are separate.</b> This page tests the SiteMinder API and maps the hotel’s room/rate plans. The hotel must also authorize Booking.com and Expedia in its channel manager account before those channels are ready. Live reservation and availability sync requires SiteMinder partner setup and certification.</p></div>
      <section className="distribution-provider-card" data-tour="distribution-provider">
        <div className="distribution-provider-head"><div className="distribution-provider-mark">SM</div><div><p className="admin-eyebrow">FIRST CONNECTOR · PMSXCHANGE</p><h2>SiteMinder</h2><p>One channel manager connection for Booking.com, Expedia, and other channels available in the hotel’s SiteMinder account.</p></div><span className={`distribution-status distribution-status-${connection?.status??"draft"}`}>{connection?.lastTestStatus==="succeeded"?"API VERIFIED":connection?.status?.replaceAll("_"," ").toUpperCase()??"NOT CONFIGURED"}</span></div>
        <div className="distribution-setup-grid" data-tour="distribution-credentials">
          <label>PMS CODE<input value={form.pmsCode} disabled={!canManage||environment==="test"} onChange={(event)=>setFormValue("pmsCode",event.target.value)} placeholder="Provided by SiteMinder" maxLength={120}/>{environment==="test"&&<small>Shared sandbox uses PMSXTEST.</small>}</label>
          <label>HOTEL CODE<input value={form.hotelCode} disabled={!canManage||environment==="test"} onChange={(event)=>setFormValue("hotelCode",event.target.value)} placeholder="Hotel identifier from SiteMinder" maxLength={120}/>{environment==="test"&&<small>Shared sandbox uses PMSXTEST1.</small>}</label>
          <label>API USERNAME<input autoComplete="username" value={form.username} disabled={!canManage} onChange={(event)=>setFormValue("username",event.target.value)} placeholder={connection?.hasCredentials?"Saved securely · leave blank to keep":"SiteMinder PMS-level username"}/></label>
          <label>API PASSWORD<input type="password" autoComplete="new-password" value={form.password} disabled={!canManage} onChange={(event)=>setFormValue("password",event.target.value)} placeholder={connection?.hasCredentials?"Saved securely · leave blank to keep":"SiteMinder PMS-level password"}/></label>
          <label>CURRENCY<input value={form.currencyCode} disabled={!canManage} onChange={(event)=>setFormValue("currencyCode",event.target.value.toUpperCase())} maxLength={3} placeholder="NGN"/></label>
          <label>PRICING MODEL<select value={form.pricingModel} disabled={!canManage} onChange={(event)=>setFormValue("pricingModel",event.target.value as "PDP"|"OBP")}><option value="PDP">Per day pricing</option><option value="OBP">Occupancy based pricing</option></select><small>Must match the SiteMinder integration setup.</small></label>
          {environment==="production"&&<><label>REST API BASE URL<input value={form.restBaseUrl} disabled={!canManage} onChange={(event)=>setFormValue("restBaseUrl",event.target.value)} placeholder="Production endpoint from SiteMinder"/></label><label>SOAP SERVICE ENDPOINT<input value={form.soapEndpoint} disabled={!canManage} onChange={(event)=>setFormValue("soapEndpoint",event.target.value)} placeholder="Production endpoint from SiteMinder"/></label></>}
        </div>
        {connection?.lastTestedAt&&<div className={`distribution-test-result${connection.lastTestStatus==="succeeded"?" is-success":" is-error"}`}><b>{connection.lastTestStatus==="succeeded"?"API access verified":"Last connection test failed"}</b><span>{connection.lastError??`Last checked ${localDateTime(connection.lastTestedAt)}. API verification does not confirm that OTA channels are active.`}</span></div>}
        {!canManage&&<p className="distribution-readonly-note">Your account can review channel setup. A manager with distribution management access must update connection settings.</p>}
        {canManage&&<div className="distribution-actions"><button type="button" className="distribution-primary" data-tour="distribution-save" onClick={()=>void saveSettings()} disabled={Boolean(saving)||!form.pmsCode.trim()||!form.hotelCode.trim()}>{saving==="settings"?"SAVING SECURE SETTINGS…":"SAVE CONNECTION SETTINGS"}</button><button type="button" className="distribution-secondary" data-tour="distribution-test" onClick={()=>void testConnection()} disabled={Boolean(saving)||!connection?.hasCredentials}>{saving==="test"?"TESTING SITE…":"TEST & FETCH ROOM MAPPINGS"}</button>{connection?.hasCredentials&&<small>Credentials are encrypted before they are stored and never shown again.</small>}</div>}
        {environment==="production"&&<p className="distribution-partner-note">Production connection needs SiteMinder-issued partner credentials, the production endpoints, and completed certification. <a href="https://www.siteminder.com/integrations/apply-now/" target="_blank" rel="noreferrer">SiteMinder partner application ↗</a></p>}
      </section>

      {connection&&<>
        <section className="distribution-panel" data-tour="distribution-channel-setup"><div className="distribution-panel-heading"><div><p className="admin-eyebrow">CHANNEL ACTIVATION</p><h2>Booking.com &amp; Expedia</h2><p>Record the OTA property reference and setup progress after the channel is authorized in SiteMinder.</p></div><span>{channels.filter((item)=>item.setupStatus==="ready").length} OF {channels.length} READY</span></div>
          <div className="distribution-channel-grid">{channels.map((channel)=>{const draft=channelDrafts[channel.id]??{externalPropertyId:"",setupStatus:channel.setupStatus,notes:channel.notes??""};return <article className="distribution-channel-card" key={channel.id}><header><div className={`distribution-channel-monogram distribution-channel-${channel.channelCode}`}>{channel.channelCode==="booking_com"?"B":"E"}</div><div><h3>{channel.displayName}</h3><a href={channelPath(channel.channelCode)} target="_blank" rel="noreferrer">OPEN PARTNER ACCOUNT ↗</a></div><span className={`distribution-status distribution-status-${channel.setupStatus}`}>{channel.setupStatus.replaceAll("_"," ").toUpperCase()}</span></header><label>EXTERNAL PROPERTY / HOTEL ID<input value={draft.externalPropertyId} disabled={!canManage} onChange={(event)=>setChannelDrafts((current)=>({...current,[channel.id]:{...draft,externalPropertyId:event.target.value}}))} placeholder="Enter the ID from your OTA listing" maxLength={160}/></label><label>SETUP STATUS<select value={draft.setupStatus} disabled={!canManage} onChange={(event)=>setChannelDrafts((current)=>({...current,[channel.id]:{...draft,setupStatus:event.target.value as Channel["setupStatus"]}}))}><option value="not_started">Not started</option><option value="pending_external">Waiting for OTA / manager approval</option><option value="ready">Ready in channel manager</option><option value="paused">Paused</option><option value="error">Needs attention</option></select></label><label>SETUP NOTES<textarea rows={2} maxLength={2000} value={draft.notes} disabled={!canManage} onChange={(event)=>setChannelDrafts((current)=>({...current,[channel.id]:{...draft,notes:event.target.value}}))} placeholder="Optional connection notes for the team"/></label>{canManage&&<button type="button" onClick={()=>void saveChannel(channel)} disabled={Boolean(saving)}>{saving===channel.id?"SAVING…":"SAVE CHANNEL DETAILS"}</button>}</article>;})}</div>
        </section>

        <section className="distribution-panel" data-tour="distribution-mappings"><div className="distribution-panel-heading"><div><p className="admin-eyebrow">ROOM &amp; RATE MAPPING</p><h2>Match SiteMinder to hotel inventory</h2><p>Every external room/rate pair must map to one internal room type and rate plan before syncing.</p></div><span>{mappedCount} OF {mappings.length} MAPPED</span></div>
          {mappings.length===0?<div className="distribution-empty"><b>No SiteMinder room/rate mappings loaded yet.</b><span>Save your sandbox or partner details, then run “Test &amp; fetch room mappings.”</span></div>:<div className="distribution-mapping-list">{mappings.map((row)=>{const draft=mappingDrafts[row.id]??{roomTypeId:"",ratePlanId:""};return <article key={row.id}><div className="distribution-external-map"><b>{row.externalRoomTypeName||row.externalRoomTypeCode}</b><small>ROOM CODE · {row.externalRoomTypeCode}</small><b>{row.externalRatePlanName||"Base rate"}</b><small>RATE CODE · {row.externalRatePlanCode||"—"}</small></div><span className="distribution-map-arrow">→</span><label>HOTEL ROOM TYPE<select disabled={!canManage} value={draft.roomTypeId} onChange={(event)=>setMappingDrafts((current)=>({...current,[row.id]:{...draft,roomTypeId:event.target.value}}))}><option value="">Choose room type</option>{data.roomTypes.map((room)=> <option key={room.id} value={room.id}>{room.name} · up to {room.maxOccupancy}</option>)}</select></label><label>RATE PLAN<select disabled={!canManage} value={draft.ratePlanId} onChange={(event)=>setMappingDrafts((current)=>({...current,[row.id]:{...draft,ratePlanId:event.target.value}}))}><option value="">Choose rate plan</option>{data.ratePlans.map((rate)=> <option key={rate.id} value={rate.id}>{rate.name} · {rate.code}</option>)}</select></label></article>;})}</div>}
          {canManage&&mappings.length>0&&<div className="distribution-actions distribution-mapping-actions"><span>{mappings.length-mappedCount} mapping{mappings.length-mappedCount===1?"":"s"} still need a room and rate plan.</span><button type="button" className="distribution-primary" onClick={()=>void saveMappings()} disabled={Boolean(saving)||mappings.some((row)=>Boolean(mappingDrafts[row.id]?.roomTypeId)!==Boolean(mappingDrafts[row.id]?.ratePlanId))}>{saving==="mappings"?"SAVING MAPPINGS…":"SAVE ROOM & RATE MAPPINGS"}</button></div>}
        </section>
      </>}
      <section className="distribution-panel" data-tour="distribution-activity"><div className="distribution-panel-heading"><div><p className="admin-eyebrow">CONNECTION AUDIT</p><h2>Recent setup activity</h2><p>Connection checks, mapping changes, and channel setup updates.</p></div><span>{events.length} EVENTS</span></div>{events.length?<div className="distribution-events">{events.map((event)=><article key={event.id}><span className={`distribution-event-dot distribution-event-${event.status}`}/><div><b>{event.summary}</b><small>{event.eventType.replaceAll("_"," ")} · {event.direction} · {event.traceToken?`Trace ${event.traceToken}`:"Admin activity"}</small></div><time>{localDateTime(event.createdAt)}</time></article>)}</div>:<div className="distribution-empty"><b>No channel setup activity yet.</b><span>Connection checks and configuration updates will be listed here.</span></div>}</section>
      {!embedded&&<footer className="finance-foot"><span>REGAL EMPIRE · DISTRIBUTION</span><span>Signed in as {user.email}</span></footer>}
    </section>
  </div>;
}
