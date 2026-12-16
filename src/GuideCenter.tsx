import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import "./guide-center.css";

type TourStep = { target?:string; title:string; detail:string; advanceOnClick?:boolean };
type PageTour = { id:string; title:string; summary:string; permission?:string; steps:TourStep[] };
const step = (target:string,title:string,detail:string,advanceOnClick=false):TourStep=>({target,title,detail,advanceOnClick});
const noPermissions: string[] = [];

const guestTours:Record<string,PageTour[]> = {
  home:[{id:"booking-search",title:"Search for a room",summary:"Set your stay dates, guest count, and check availability.",steps:[
    step('[data-tour="home-check-in"]',"Choose your dates","Pick your arrival and departure dates."),
    step('[data-tour="home-guests"]',"Set your guests","Choose the number of adults and children."),
    step('[data-tour="home-check-availability"]',"Find a room","See rooms available for your dates.",true),
  ]}],
  rooms:[{id:"choose-room",title:"Choose and add a room",summary:"Compare a room, enter its traveler details, and add it to your stay.",steps:[
    step('[data-tour="rooms-page-intro"]',"Browse the rooms","Compare room types and prices."),
    step('[data-tour="rooms-category-nav"]',"Jump to a room","Tap a room name to find it quickly."),
    step('[data-tour="rooms-first-room"]',"Check the room","See its photos, features, price, and availability."),
    step('[data-tour="rooms-book-button"]',"Book this room","Tap Book Now if it’s available. If not, try different dates."),
    step('[data-tour="guest-modal-dates"]',"Choose this stay’s dates","Set this room’s arrival and departure."),
    step('[data-tour="guest-modal-details"]',"Add traveler details","Enter the guest’s name, email, and phone."),
    step('[data-tour="guest-modal-proceed"]',"Add to cart","Continue to check availability and add this room.",true),
  ]}],
  checkout:[{id:"checkout-payment",title:"Review your stay and pay",summary:"Check each room, add another if needed, then choose a payment method.",steps:[
    step('[data-tour="checkout-cart"]',"Review your rooms","Check each room’s dates, guest, and total."),
    step('[data-tour="checkout-add-room"]',"Add another room","Return to Rooms. You can add each room type once.",true),
    step('[data-tour="checkout-payment-methods"]',"Choose how to pay","Select an available payment option."),
    step('[data-tour="checkout-pay"]',"Pay securely","Continue to the selected payment provider.",true),
    step('[data-tour="checkout-total"]',"Check your total","Your booking is confirmed after payment succeeds."),
  ]}],
  facilities:[{id:"facilities",title:"Explore hotel facilities",summary:"Browse amenities and find the room booking link.",steps:[step('[data-tour="page-hero"]',"Understand this page","Use the page introduction to see what facilities are available."),step('[data-tour="facilities-list"]',"Browse the facilities","Scroll through the facility cards to see photos and details for each space."),step('[data-tour="facilities-booking"]',"Continue to rooms","Use this section to open the rooms page and begin a stay.",true)]}],
  restaurant:[{id:"restaurant",title:"Explore the restaurant",summary:"View the dining experience and contact the hotel to reserve a table.",steps:[step('[data-tour="page-hero"]',"Explore the restaurant","The page introduces the restaurant and its dining experience."),step('[data-tour="restaurant-menu"]',"View menu details","Use the menu control to reveal the available dining periods and menu information.",true),step('[data-tour="restaurant-reservations"]',"Make a dining enquiry","Use the reservation links to call or email the hotel team about a table.",true)]}],
  newyorker:[{id:"newyorker",title:"Explore NewYorker by Regal",summary:"See the poolside experience and contact the hotel team.",steps:[step('[data-tour="page-hero"]',"Explore the experience","Read about the poolside venue and review its photos and details."),step('[data-tour="newyorker-reservations"]',"Ask about hours or a group visit","Use the call or email links to contact the hotel team.",true)]}],
  relaxation:[{id:"relaxation",title:"Explore Lavish Relaxation",summary:"Browse spa and wellness services and contact the hotel.",steps:[step('[data-tour="page-hero"]',"Explore wellness services","Review the spa and wellness information on this page."),step('[data-tour="relaxation-booking"]',"Ask about a treatment","Use the booking enquiry section to contact the hotel about an appointment.",true)]}],
  about:[{id:"about",title:"Learn about the hotel",summary:"Explore the hotel story and continue to rooms or contact.",steps:[step('[data-tour="page-hero"]',"Discover Regal Empire","This page introduces the hotel and its hospitality."),step('[data-tour="about-booking"]',"Plan a visit","Continue to the rooms page or use the hotel contact options.",true)]}],
  contact:[{id:"contact",title:"Contact the hotel",summary:"Choose a contact method or send an enquiry.",steps:[step('[data-tour="contact-details"]',"Choose how to reach the hotel","Use the email, phone, and directions links for direct help."),step('[data-tour="contact-form"]',"Send an enquiry","Complete the contact form with your details and request, then submit it to the hotel team.",true)]}],
  gallery:[{id:"gallery",title:"Browse the hotel gallery",summary:"View hotel photos and continue to booking.",steps:[step('[data-tour="gallery-grid"]',"Browse the gallery","Select a photo to view it larger, then move through the gallery images."),step('[data-tour="gallery-booking"]',"Continue to booking","Use the booking link to view room options.",true)]}],
};

const staffTours:Record<string,PageTour[]> = {
  invite:[{id:"activate-staff-account",title:"Activate your staff account",summary:"Set a secure password and finish accepting your invitation.",steps:[step('[data-tour="invite-password"]',"Create your password","Choose a password with at least 12 characters."),step('[data-tour="invite-confirm"]',"Confirm your password","Enter the same password again."),step('[data-tour="invite-submit"]',"Activate your account","Save your password to finish setup.",true),step('[data-tour="invite-signin"]',"Continue to staff sign-in","Your account is ready. Open the staff portal to sign in.")]}],
  overview:[{id:"dashboard",title:"Use your staff dashboard",summary:"Open authorized work areas and find your account tools.",steps:[step('[data-tour="admin-menu"]',"Open your navigation","Open pages your role can access.",true),step('[data-tour="admin-modules"]',"Choose an available work area","Tap a card to open that work area.")]}],
  bookings:[
    {id:"find-reservation",title:"Find and review a reservation",summary:"Find a booking and open its details.",permission:"bookings.read",steps:[step('[data-tour="reservation-filters"]',"Search or filter stays","Search by guest or filter by status and date."),step('[data-tour="reservation-list"]',"Review the reservation","See each guest’s room, dates, payment, and status."),step('[data-tour="reservation-details"]',"Open reservation details","Tap Details to view the full booking.",true)]},
    {id:"create-reservation",title:"Create a front-desk reservation",summary:"Enter guest details and assign a room.",permission:"bookings.manage",steps:[step('[data-tour="reservation-create"]',"Start a front-desk booking","Create a booking and assign an available room."),step('[data-tour="reservation-guest"]',"Enter the guest’s details","Enter the guest’s name, email, and phone."),step('[data-tour="reservation-dates"]',"Choose the stay dates and guests","Choose dates and number of guests."),step('[data-tour="reservation-room"]',"Select the room type","Pick the room type."),step('[data-tour="reservation-submit"]',"Confirm and assign","Save to reserve and assign the room.",true)]},
    {id:"manage-stay",title:"Manage check-in and check-out",summary:"Check guests in or out.",permission:"bookings.check_in",steps:[step('[data-tour="reservation-list"]',"Find the guest’s reservation","Find the confirmed booking."),step('[data-tour="reservation-row-actions"]',"Use the stay action","Tap Check In or Check Out when needed.",true)]},
  ],
  inventory:[
    {id:"inventory-review",title:"Review room inventory",summary:"View room counts and status.",permission:"rooms.read",steps:[step('[data-tour="inventory-stats"]',"Review the inventory summary","See rooms, maintenance, and room types."),step('[data-tour="inventory-tabs"]',"Switch inventory views","Switch between physical rooms and room types.",true),step('[data-tour="inventory-list"]',"Inspect room details","Review each room’s status and details.")]},
    {id:"add-physical-room",title:"Add a physical room",summary:"Add a physical hotel room.",permission:"rooms.manage",steps:[step('[data-tour="inventory-add"]',"Start adding a room","Add one real room to inventory."),step('[data-tour="inventory-room-form"]',"Enter the room number and type","Enter its number, type, and status."),step('[data-tour="inventory-room-images"]',"Add room photos","Add up to six room photos."),step('[data-tour="inventory-room-save"]',"Save the physical room","Save to include it in room searches.",true)]},
    {id:"manage-room-types",title:"Manage room types and rates",summary:"Create room types and set prices.",permission:"rooms.manage",steps:[step('[data-tour="inventory-tabs"]',"Open room types","Room types set capacity, photos, size, and price."),step('[data-tour="inventory-add"]',"Create or edit a room type","Enter room details and nightly price."),step('[data-tour="inventory-type-images"]',"Manage the room gallery","Upload or replace room photos."),step('[data-tour="inventory-type-save"]',"Save the room type","Save to use this room type.",true)]},
  ],
  guests:[{id:"guest-records",title:"Find a guest record",summary:"Find guests and view their stay history.",permission:"guests.read",steps:[step('[data-tour="guest-search"]',"Search guest profiles","Search by name, email, or phone."),step('[data-tour="guest-list"]',"Review guest history","Tap a guest to see their contact and stays.")]}],
  finance:[{id:"finance-report",title:"Review financial analytics",summary:"Choose dates and review payments.",permission:"payments.read",steps:[step('[data-tour="finance-period"]',"Choose the reporting period","Choose a quick period or enter exact dates."),step('[data-tour="finance-kpis"]',"Read the summary figures","Review payments, refunds, expenses, and net income."),step('[data-tour="finance-ledger"]',"Review transactions or audit activity","Switch between booking and service records or the staff audit.",true),step('[data-tour="finance-audit-export"]',"Download or print the audit","Open Activity Audit, then download a CSV or print the filtered report.")]}],
  dailyClose:[{id:"daily-finance-close",title:"Close and reconcile a business day",summary:"Match recorded activity to settlements, counted receipts, refunds, and expenses.",permission:"payments.read",steps:[step('[data-tour="daily-close-date"]',"Choose the business date","Select the date you are reconciling."),step('[data-tour="daily-close-summary"]',"Check the totals","See expected receipts, outflows, booking value, and lines needing review."),step('[data-tour="daily-close-lines"]',"Compare each source","Enter statement or counted amounts, then document any difference.",true),step('[data-tour="daily-close-start"]',"Start the close","Save a snapshot before entering the actual totals."),step('[data-tour="daily-close-finalize"]',"Lock the reconciled day","Add handover notes and close once every line is reconciled.",true)]}],
  distribution:[{id:"channel-connections",title:"Set up booking channels",summary:"Connect SiteMinder, map hotel room rates, and track OTA setup.",permission:"distribution.read",steps:[step('[data-tour="distribution-provider"]',"Review the channel manager","SiteMinder is the first connector for Booking.com and Expedia."),step('[data-tour="distribution-credentials"]',"Enter the SiteMinder details","Use credentials and codes supplied by the SiteMinder integration team."),step('[data-tour="distribution-test"]',"Test and load room rates","Verify API access and retrieve the room/rate pairs to map.",true),step('[data-tour="distribution-channel-setup"]',"Track Booking.com and Expedia","Record the OTA property IDs and whether the manager approved the connections.",true),step('[data-tour="distribution-mappings"]',"Map hotel rooms and rate plans","Link every SiteMinder pair to the matching hotel room and rate plan.",true),step('[data-tour="distribution-activity"]',"Review connection activity","Check recent setup changes and connection test results.")]}],
  expenses:[{id:"expense-review",title:"Review expense records",summary:"Search and filter hotel costs by category, status, and date.",permission:"payments.read",steps:[step('[data-tour="expense-history"]',"Review past costs","Search and filter expenses by category, status, or date.")]},{id:"expense-records",title:"Record a hotel expense",summary:"Enter a cost and track whether it has been paid.",permission:"payments.manage",steps:[step('[data-tour="expense-form"]',"Record a hotel cost","Enter a cost such as supplies, payroll, utilities, or maintenance."),step('[data-tour="expense-status"]',"Set its payment status","Mark it paid now or leave it pending to follow up.")]}],
  folios:[{id:"guest-folios",title:"Review guest bills",summary:"Find a guest stay and check charges, payments, and balance due.",permission:"folios.read",steps:[step('[data-tour="folio-register"]',"Find the guest stay","Search by name, booking reference, or folio number."),step('[data-tour="folio-status"]',"Filter the stay list","Switch between open, all, and closed folios."),step('[data-tour="folio-detail"]',"Review the guest bill","Open a stay to see itemized charges, payments, refunds, and invoice details.")]}],
  serviceSales:[{id:"service-bills-review",title:"Review service bills",summary:"See recent orders, their payment status, and totals.",permission:"service_sales.read",steps:[step('[data-tour="service-register"]',"Review service bills","Check recent orders, payment status, and totals.")]},{id:"service-billing",title:"Record a service bill",summary:"Select a guest, add items, and record payment status.",permission:"service_sales.manage",steps:[step('[data-tour="service-order-form"]',"Start a service order","Choose a department and find the guest or walk-in customer."),step('[data-tour="service-catalog-picker"]',"Add the items ordered","Search the menu or service catalog, then set each quantity."),step('[data-tour="service-order-payment"]',"Settle or track the bill","Choose paid or unpaid and record the payment method when collected."),step('[data-tour="service-register"]',"Review service bills","Check recent orders and record later payments.")]}],
  serviceCatalog:[{id:"service-stock",title:"Manage services and stock",summary:"Create priced items, edit services, and receive stock.",permission:"service_catalog.read",steps:[step('[data-tour="catalog-department"]',"Choose a department","View the restaurant, bar, spa, laundry, or other service items."),step('[data-tour="catalog-list"]',"Review items and stock","Check per-unit prices, available stock, and item status."),step('[data-tour="catalog-form"]',"Create or edit an item","Enter its name and per-unit price, then choose whether to track stock.")]}],
  staffActivity:[{id:"staff-sign-in-history",title:"Monitor staff sign-ins",summary:"See active sessions and filter sign-in or sign-out events.",permission:"staff.manage",steps:[step('[data-tour="staff-activity-stats"]',"Check current access","Review active sessions and today’s sign-ins and sign-outs."),step('[data-tour="staff-activity-sessions"]',"Review active sessions","See who is signed in and check their device and address."),step('[data-tour="staff-activity-filters"]',"Find a staff event","Search for a staff member and filter by event or date."),step('[data-tour="staff-activity-history"]',"Review the access history","Check when staff signed in or out, and the device and address used.")]}],
  refunds:[{id:"refund-process",title:"Record a manual refund",summary:"Record a refund sent by the manager.",permission:"payments.read",steps:[step('[data-tour="refund-tabs"]',"Choose a refund list","View eligible payments or recent refunds."),step('[data-tour="refund-list"]',"Select the payment or refund","Check the guest and amount before continuing."),step('[data-tour="refund-action"]',"Start or record the refund","After the manager sends the money, record the refund here.",true)]}],
  operations:[{id:"operations-work",title:"Work with hotel operations",summary:"Open housekeeping or maintenance tasks.",permission:"housekeeping.read|maintenance.read",steps:[step('[data-tour="operations-stats"]',"Review operational priorities","See rooms needing attention and open tasks."),step('[data-tour="operations-tabs"]',"Choose an operations area","Tap Housekeeping or Maintenance."),step('[data-tour="operations-tabs"]',"Choose an operations area","Open Housekeeping or Maintenance. If your role allows changes, use New Task or Report Issue to start work.")]}],
  payments:[{id:"gateway-settings",title:"Configure a payment gateway",summary:"Choose a provider, set its credentials, and control availability.",permission:"gateways.manage",steps:[step('[data-tour="gateway-card"]',"Choose a provider","Choose a payment provider."),step('[data-tour="gateway-credentials"]',"Set the environment and credentials","Enter test or live keys. Saved keys stay hidden."),step('[data-tour="gateway-switch"]',"Enable or disable checkout","Turn this on or off for guests.",true),step('[data-tour="gateway-save"]',"Save credentials","Save your gateway settings.",true)]}],
  staff:[{id:"staff-permissions",title:"Add staff and assign access",summary:"Add staff and choose their access.",permission:"staff.manage",steps:[step('[data-tour="staff-add"]',"Add a team member","Enter their details and choose a role."),step('[data-tour="staff-roles"]',"Assign roles","Roles control which pages they can use."),step('[data-tour="staff-create-submit"]',"Create the account","Save the account.",true),step('[data-tour="staff-invite-link"]',"Share the setup link","Copy and send their setup link.")] }],
  security:[{id:"change-password",title:"Change your staff password",summary:"Change your staff password.",steps:[step('[data-tour="security-current"]',"Verify your current password","Enter your current password."),step('[data-tour="security-new"]',"Choose a new password","Choose a new password with 12 or more characters."),step('[data-tour="security-submit"]',"Update your password","Save your new password.",true)]}],
  settings:[{id:"site-settings",title:"Update hotel site settings",summary:"Update the website details and look.",permission:"settings.manage",steps:[step('[data-tour="settings-tabs"]',"Choose what to edit","Choose what you want to update."),step('[data-tour="settings-editor"]',"Edit the selected information","Edit these details or upload site media."),step('[data-tour="settings-save"]',"Save your changes","Save your website changes.",true)]}],
};

function pageKey(path:string,audience:"guest"|"staff") {
  const value=path.replace(/\/+$/,"")||"/";
  if(audience==="guest") {
    if(value==="/rooms")return "rooms"; if(value==="/checkout")return "checkout"; if(value==="/facilities")return "facilities";
    if(value==="/our-restaurant")return "restaurant"; if(value==="/newyorker-by-regal")return "newyorker"; if(value==="/lavish-relaxation")return "relaxation";
    if(value==="/about-us")return "about"; if(value==="/contact")return "contact"; if(value==="/gallery")return "gallery"; return "home";
  }
  if(value==="/admin/inventory")return "inventory"; if(value==="/admin/bookings")return "bookings"; if(value==="/admin/guests")return "guests";
  if(value.startsWith("/admin/accept-invite"))return "invite";
  if(value==="/admin/finance/daily-close")return "dailyClose"; if(value==="/admin/distribution")return "distribution"; if(value==="/admin/finance")return "finance"; if(value==="/admin/refunds")return "refunds"; if(value==="/admin/operations")return "operations";
  if(value==="/admin/expenses")return "expenses"; if(value==="/admin/folios")return "folios";
  if(value==="/admin/service-sales")return "serviceSales"; if(value==="/admin/service-catalog")return "serviceCatalog"; if(value==="/admin/staff-activity")return "staffActivity";
  if(value==="/admin/payments")return "payments"; if(value==="/admin/staff")return "staff"; if(value==="/admin/security")return "security";
  if(value==="/admin/settings")return "settings"; return "overview";
}

export default function GuideCenter({ audience, permissions=noPermissions, isSuperAdministrator=false }: { audience:"guest"|"staff"; permissions?:string[]; isSuperAdministrator?:boolean }) {
  const path=window.location.pathname; const currentPage=pageKey(path,audience); const [open,setOpen]=useState(false); const [activeTourId,setActiveTourId]=useState<string|null>(null); const [stepIndex,setStepIndex]=useState(0); const [rect,setRect]=useState<DOMRect|null>(null); const [targetReady,setTargetReady]=useState(true);
  const tours=useMemo(()=>{
    const all=(audience==="guest"?guestTours:staffTours)[currentPage]??[];
    return all.filter((tour)=>!tour.permission||isSuperAdministrator||tour.permission.split("|").some((key)=>permissions.includes(key)));
  },[audience,currentPage,permissions,isSuperAdministrator]);
  const activeTour=tours.find((tour)=>tour.id===activeTourId)??null; const currentStep=activeTour?.steps[stepIndex]??null;
  const launcherText=audience==="guest"?"PAGE TOUR":"PAGE TOUR";
  const storageKey=`regal-page-tour-v2:${audience}:${currentPage}`;

  useEffect(()=>{
    try { if(tours.length&&!localStorage.getItem(storageKey)){localStorage.setItem(storageKey,"seen");setActiveTourId(tours[0].id);setStepIndex(0);setOpen(true);} }
    catch { /* The tour is still available from its launcher. */ }
  },[storageKey,tours]);

  useEffect(()=>{
    if(!open||!activeTour||!currentStep?.target){setRect(null);setTargetReady(true);return;}
    let target:Element|null=null; let timer:number|undefined; let revealTimer:number|undefined; let didAutoScroll=false; let isAutoScrolling=false;
    setRect(null);setTargetReady(false);
    const update=()=>{
      const nextTarget=document.querySelector(currentStep.target!);
      if(target&&target!==nextTarget)target.classList.remove("product-tour-highlight");
      target=nextTarget;
      if(!target){setRect(null);setTargetReady(true);return;}
      target.classList.add("product-tour-highlight");
      const bounds=target.getBoundingClientRect();
      const outsideViewport=bounds.top<84||bounds.bottom>window.innerHeight-96||bounds.left<8||bounds.right>window.innerWidth-8;
      if(outsideViewport&&!didAutoScroll){
        didAutoScroll=true;isAutoScrolling=true;setRect(null);
        target.scrollIntoView({behavior:"smooth",block:"center",inline:"nearest"});
        revealTimer=window.setTimeout(()=>{isAutoScrolling=false;setRect(target?.getBoundingClientRect()??null);setTargetReady(true);},550);
        return;
      }
      if(isAutoScrolling)return;
      setRect(bounds);setTargetReady(true);
    };
    const delayedUpdate=()=>{if(isAutoScrolling)return;window.clearTimeout(timer);timer=window.setTimeout(update,100);};
    update();
    window.addEventListener("scroll",delayedUpdate,true);window.addEventListener("resize",delayedUpdate);
    const observer=new MutationObserver(delayedUpdate);observer.observe(document.body,{childList:true,subtree:true});
    const originalTarget:Element|null=document.querySelector(currentStep.target!);
    if(currentStep.advanceOnClick){const onTargetClick=(event:Event)=>{if(originalTarget?.contains(event.target as Node)){window.setTimeout(()=>setStepIndex((index)=>Math.min(index+1,(activeTour?.steps.length??1)-1)),120);}};originalTarget?.addEventListener("click",onTargetClick);return()=>{originalTarget?.removeEventListener("click",onTargetClick);originalTarget?.classList.remove("product-tour-highlight");window.clearTimeout(timer);window.clearTimeout(revealTimer);window.removeEventListener("scroll",delayedUpdate,true);window.removeEventListener("resize",delayedUpdate);observer.disconnect();};}
    return()=>{originalTarget?.classList.remove("product-tour-highlight");window.clearTimeout(timer);window.clearTimeout(revealTimer);window.removeEventListener("scroll",delayedUpdate,true);window.removeEventListener("resize",delayedUpdate);observer.disconnect();};
  },[open,activeTour,stepIndex,currentStep]);

  useEffect(()=>{if(!open)return;const esc=(event:KeyboardEvent)=>{if(event.key==="Escape")stop();};window.addEventListener("keydown",esc);return()=>window.removeEventListener("keydown",esc);},[open]);
  function stop(){setOpen(false);setActiveTourId(null);setStepIndex(0);setRect(null);}
  function openCatalog(){setStepIndex(0);if(tours.length===1){setActiveTourId(tours[0].id);setOpen(true);return;}setActiveTourId(null);setOpen(true);}
  function startTour(id:string){setActiveTourId(id);setStepIndex(0);}
  function next(){if(!activeTour)return;if(stepIndex<activeTour.steps.length-1)setStepIndex(stepIndex+1);else{setActiveTourId(null);setStepIndex(0);}}
  function previous(){setStepIndex(Math.max(0,stepIndex-1));}

  const vw=typeof window!=="undefined"?window.innerWidth:0;const vh=typeof window!=="undefined"?window.innerHeight:0;
  const spotlight=rect?{top:Math.max(0,rect.top-8),left:Math.max(0,rect.left-8),right:Math.min(vw,rect.right+8),bottom:Math.min(vh,rect.bottom+8)}:null;
  const tipWidth=Math.min(300,Math.max(220,vw-24));const tipHeight=154;
  const tipBelow=spotlight?vh-spotlight.bottom>=tipHeight+52||(spotlight.top<tipHeight+52&&vh-spotlight.bottom>=spotlight.top):true;
  const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));
  const tipStyle=spotlight?{top:clamp(tipBelow?spotlight.bottom+38:spotlight.top-tipHeight-38,12,Math.max(12,vh-tipHeight-12)),left:clamp((spotlight.left+spotlight.right-tipWidth)/2,12,Math.max(12,vw-tipWidth-12)),width:tipWidth}:{top:"50%",left:"50%",transform:"translate(-50%, -50%)"};
  const pointerStyle=spotlight?{top:tipBelow?spotlight.bottom+2:spotlight.top-34,left:clamp((spotlight.left+spotlight.right)/2-17,10,vw-44)}:undefined;

  return createPortal(<>
    <button type="button" className={`guide-launcher guide-launcher-${audience}`} onClick={openCatalog} aria-haspopup="dialog" aria-label={`Start a guided tour of this ${audience} page`}><span aria-hidden="true">✦</span><b>{launcherText}</b></button>
    {open&&<div className="product-tour-layer">
      {spotlight?<>
        <div className="product-tour-shade" style={{top:0,left:0,width:vw,height:spotlight.top}}/>
        <div className="product-tour-shade" style={{top:spotlight.top,left:0,width:spotlight.left,height:Math.max(0,spotlight.bottom-spotlight.top)}}/>
        <div className="product-tour-shade" style={{top:spotlight.top,left:spotlight.right,width:Math.max(0,vw-spotlight.right),height:Math.max(0,spotlight.bottom-spotlight.top)}}/>
        <div className="product-tour-shade" style={{top:spotlight.bottom,left:0,width:vw,height:Math.max(0,vh-spotlight.bottom)}}/>
        <div className="product-tour-ring" style={{top:spotlight.top,left:spotlight.left,width:spotlight.right-spotlight.left,height:spotlight.bottom-spotlight.top}}/>
      </>:<div className="product-tour-shade product-tour-shade-full"/>}
      {activeTour&&currentStep?<>
        {spotlight&&<span className={`product-tour-pointer ${tipBelow?"points-up":"points-down"}`} style={pointerStyle} aria-hidden="true">{tipBelow?"↑":"↓"}</span>}
        <section className="product-tour-card" style={tipStyle as React.CSSProperties} role="dialog" aria-modal="true" aria-labelledby="tour-step-title">
        <div className="product-tour-card-top"><span>{String(stepIndex+1).padStart(2,"0")} / {String(activeTour.steps.length).padStart(2,"0")}</span><button type="button" onClick={stop} aria-label="End page tour">×</button></div>
        <h2 id="tour-step-title">{currentStep.title}</h2><p>{currentStep.detail}</p>{currentStep.target&&!rect&&<small className="product-tour-target-note">{targetReady?"This item is not available in this view.":"Moving this item into view…"}</small>}
        <div className="product-tour-controls"><button type="button" onClick={previous} disabled={stepIndex===0}>BACK</button><span>{currentStep.advanceOnClick?"Tap the highlighted item or Next":"Tap Next to continue"}</span><button type="button" className="product-tour-next" onClick={next}>{stepIndex===activeTour.steps.length-1?"DONE":"NEXT"}</button></div>
        </section>
      </>:<section className="product-tour-catalog" role="dialog" aria-modal="true" aria-labelledby="tour-catalog-title"><header><div><span>{audience==="guest"?"GUEST PAGE":"STAFF PAGE"}</span><h2 id="tour-catalog-title">Choose a quick guide</h2></div><button type="button" onClick={stop} aria-label="Close page tours">×</button></header><p className="product-tour-catalog-intro">Short tips for this page.</p><div className="product-tour-options">{tours.map((tour,index)=><button key={tour.id} type="button" onClick={()=>startTour(tour.id)}><span>{String(index+1).padStart(2,"0")}</span><div><b>{tour.title}</b><small>{tour.summary}</small></div><i>START →</i></button>)}</div><footer><span>{tours.length?`${tours.length} quick guide${tours.length===1?"":"s"}`:"No guide for this page."}</span><button type="button" onClick={stop}>CLOSE</button></footer></section>}
    </div>}
  </>,document.body);
}
