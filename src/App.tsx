import { FormEvent, useEffect, useRef, useState } from "react";
import AdminApp from "./AdminApp";
import { applyPublicSiteSettings, applySiteAppearance, type RuntimeAppearance, siteConfig } from "./config";
import { paymentProviderBrand } from "./paymentProviderBrand";
import { printBill } from "./printBill";
import "./topbar-social-icons.css";

type Room = {
  id: string;
  slug?: string;
  name: string;
  priceNaira: number;
  maxGuests: number;
  sizeSqft: number | null;
  imageUrl: string;
  imageUrls?: string[];
  physicalRoomCount?: number;
  description: string;
};
type AvailabilityItem = { roomTypeId: string; roomTypeName: string; availableRooms: number; totalRooms: number; requestedRooms: number; fitsGuestCount: boolean; available: boolean; reason: "no_inventory" | "guest_capacity" | "fully_booked" | null };
type CartRoom = { id: string; name: string; priceNaira: number; maxGuests: number; sizeSqft: number | null; imageUrl: string; description: string; guest: StayGuest; checkIn: string; checkOut: string; adults: number; children: number };
type SavedStaySearch = { checkIn: string; checkOut: string; adults: string; children: number };
type StayGuest = { name: string; email: string; phone: string };
type PendingCheckoutAttempt = { providerCode: string; paymentReference: string };
type PublicHotelMedia = { id: string; mediaType: "hero" | "gallery"; url: string; altText: string; sortOrder: number };
type CheckoutReceipt = { bookingReference:string; guestName:string; email:string; phone:string; currencyCode:string; roomSubtotal:string; discountTotal:string; taxTotal:string; additionalChargesTotal:string; grandTotal:string; createdAt:string; payment:{paymentReference:string;amount:string;currencyCode:string;providerCode:string|null;status:string;receivedAt:string|null}; rooms:Array<{bookingReference:string;guestName:string;email:string;phone:string;roomTypeName:string;checkIn:string;checkOut:string;adultCount:number;childCount:number;roomNumber:string|null;currencyCode:string;roomSubtotal:string;discountTotal:string;taxTotal:string;additionalChargesTotal:string;grandTotal:string;priceLines:Array<{description:string;quantity:string;unitAmount:string;lineTotal:string;currencyCode:string}>}> };
const staySearchStorageKey = "regal-empire-stay-search-v1";
const stayCartStorageKey = "regal-empire-stay-cart-v1";
const pendingCheckoutStorageKey = "regal-empire-pending-checkout-v1";
function getSavedStaySearch(): SavedStaySearch | null {
  try { const value = localStorage.getItem(staySearchStorageKey); return value ? JSON.parse(value) as SavedStaySearch : null; } catch { return null; }
}
function getSavedStayCart(): CartRoom[] {
  try { const value = localStorage.getItem(stayCartStorageKey); const parsed = value ? JSON.parse(value) as CartRoom[] : []; const defaultStay = getSavedStaySearch() ?? { checkIn: toDateValue(new Date()), checkOut: toDateValue(shiftDate(new Date(), 1)), adults: "1", children: 0 }; return Array.isArray(parsed) ? [...new Map(parsed.map((room) => [room.id, { ...room, guest: room.guest ?? emptyGuest, checkIn: room.checkIn ?? defaultStay.checkIn, checkOut: room.checkOut ?? defaultStay.checkOut, adults: room.adults ?? Number(defaultStay.adults), children: room.children ?? defaultStay.children }])).values()] : []; } catch { return []; }
}
function getPendingCheckoutAttempt(): PendingCheckoutAttempt | null {
  try {
    const value = sessionStorage.getItem(pendingCheckoutStorageKey);
    if (!value) return null;
    const attempt = JSON.parse(value) as Partial<PendingCheckoutAttempt>;
    return typeof attempt.providerCode === "string" && ["paystack", "flutterwave", "globalpay", "monnify"].includes(attempt.providerCode)
      && typeof attempt.paymentReference === "string" && attempt.paymentReference.length > 0
      ? { providerCode: attempt.providerCode, paymentReference: attempt.paymentReference }
      : null;
  } catch { return null; }
}
const emptyGuest: StayGuest = { name: "", email: "", phone: "" };

const imageBase = siteConfig.assetsBaseUrl;
const fallbackRooms: Room[] = [
  { id: "10000000-0000-4000-8000-000000000001", name: "Classic Room", priceNaira: 40_000, maxGuests: 2, sizeSqft: 456, imageUrl: `${imageBase}/2026/05/IMG_1736-1200x900.webp`, description: "Comfortable, practical, and budget-friendly, with all the essentials for a relaxing stay." },
  { id: "10000000-0000-4000-8000-000000000002", name: "Standard Room", priceNaira: 60_000, maxGuests: 2, sizeSqft: 456, imageUrl: `${imageBase}/2023/05/IMG_1509-1200x900.webp`, description: "Thoughtful modern comforts, cozy bedding, and a little more room to settle in." },
  { id: "10000000-0000-4000-8000-000000000003", name: "Deluxe Executive", priceNaira: 120_000, maxGuests: 3, sizeSqft: 560, imageUrl: `${imageBase}/2023/05/IMG_3262-1-scaled.webp`, description: "Generous space, refined finishes, and a comfortable place to work or unwind." },
  { id: "10000000-0000-4000-8000-000000000004", name: "Diplomatic Suite", priceNaira: 150_000, maxGuests: 3, sizeSqft: 1162, imageUrl: `${imageBase}/2023/05/IMG_1535-scaled.webp`, description: "A spacious apartment-style retreat with separate sitting and entertainment areas." },
];
const roomFeatures: Record<string, string[]> = {
  "Classic Room": ["456 ft²", "2 Guests", "1 Bed", "1 Bathroom", "Free WIFI", "Air Conditioning"],
  "Standard Room": ["456 ft²", "2 Guests", "1 Bed", "1 Bathroom", "Free WIFI", "Air Conditioning"],
  "Deluxe Executive": ["560 ft²", "3 Guests", "1 Bed", "1 Bathroom", "Dedicated WIFI", "Air Conditioning"],
  "Diplomatic Suite": ["1162 ft²", "3 Guests", "1 Bed", "2 Bathrooms", "Free WIFI", "Air Conditioning"],
};
const roomFeatureIcon = (feature: string) => feature.includes("ft²") ? "↗" : /guest/i.test(feature) ? "♙" : /bed/i.test(feature) ? "▰" : /bath/i.test(feature) ? "◒" : /wifi/i.test(feature) ? "⌁" : "❄";
const facilities = [
  { name: "Our Prestine Lobby", heading: "A Grand Welcome Awaits", text: "Step into a beautifully designed lobby where timeless elegance meets modern hospitality. From seamless check-ins to personalized concierge assistance, our welcoming reception area creates a memorable first impression and ensures every guest feels at home from the moment they arrive.", image: `${imageBase}/2026/07/Lobby-e1783618203973-780x644.webp` },
  { name: "Lounge", heading: "Elegant Lounge Experience", text: "Relax in a warm and sophisticated setting designed for both leisure and informal meetings. Whether you’re enjoying a freshly brewed coffee, meeting friends, or simply unwinding after a busy day, our stylish lounge offers the perfect atmosphere with exceptional service and refined comfort.", image: `${imageBase}/2026/07/Screenshot-2026-07-09-at-5.35.06-PM-scaled-e1783615085706-780x440.png` },
  { name: "Events & Meetings", heading: "Prestige Boardrooms & Event Spaces", text: "Our elegantly appointed meeting rooms and event spaces accommodate intimate executive gatherings and grand celebrations alike — each equipped with state-of-the-art AV technology, seamless connectivity, and dedicated concierge support.", image: `${imageBase}/2026/07/meeting-room-e1783614572566-780x647.webp` },
  { name: "Gym Centre", heading: "Stay Active, Stay Energized", text: "Maintain your fitness routine in our fully equipped gym center, designed to support every workout. Our modern fitness space provides everything you need to stay healthy, focused, and refreshed throughout your stay.", image: `${imageBase}/2023/03/img-43-780x520.jpg` },
  { name: "Spa & Wellness", heading: "The Imperial Spa & Wellness Retreat", text: "Surrender to total rejuvenation in our world-class spa. From signature massages and holistic therapies to steam rooms, hydrotherapy, and beauty treatments, our expert therapists tailor every session to your unique needs.", image: `${imageBase}/2023/04/lindsay-cash-Md_DhaFsnCQ-unsplash-780x520.jpg` },
  { name: "Swimming Pool", heading: "A Tranquil Escape for Relaxation", text: "Unwind and recharge in our serene swimming pool and wellness space, designed for both relaxation and rejuvenation. Every detail is crafted to elevate your stay and keep your routine effortlessly balanced.", image: `${imageBase}/2026/05/OFI9249-780x520.webp` },
];
const amenities = [
  ["✈", "Airport Pick-up Service", "Arrive in style with a reliable airport and city pick-up service."],
  ["◈", "24/7 Security & Front Desk", "Feel secure with 24/7 security and in-room safes for valuables."],
  ["⌁", "Free High Speed Wifi", "Stay connected throughout the hotel with complimentary Wi-Fi."],
  ["♧", "Laundry Services", "Laundry and dry-cleaning services are available at your convenience."],
  ["☕", "Breakfast in Bed", "Enjoy fresh pastries, coffee, and juices to start the day."],
  ["⌖", "Parking Facility", "Secure, convenient on-site parking for hotel guests."],
  ["✧", "Photography & Events", "Facility access for birthdays, weddings, anniversaries, and photoshoots."],
  ["♨", "Room Services", "Meals and drinks delivered to your door, whenever you need them."],
];
const testimonials = [
  { name: "Oliver", location: "Dubai", text: "From the moment we arrived, we felt like royalty. The attention to detail, the warmth of the staff, and the sheer elegance of the rooms exceeded every expectation. Regal Empire truly lives up to its name." },
  { name: "Freda", location: "Kenya", text: "Exceptional service. The spa alone is worth the trip. Our suite was immaculate and the in-room dining was extraordinary. This is what luxury truly looks like — refined, personal, and effortless." },
];
const attractions = [
  { category: "Nature & Adventure", name: "Ososo Hills", text: "Breathtaking rock formations and cool highland climate in Akoko-Edo. Ideal for hiking, rock climbing, and panoramic photography.", image: `${imageBase}/2026/07/2-2.webp` },
  { category: "Eco Tourism", name: "Okomu National Park", text: "Edo’s premier eco-tourism destination, home to rare wildlife, forest trails, boat rides, and birdwatching in a pristine rainforest.", image: `${imageBase}/2026/07/1-3-600x900.webp` },
  { category: "History & Art", name: "Benin National Museum", text: "Discover bronze castings, terracotta sculptures, and royal artifacts that tell the story of the Benin Kingdom.", image: `${imageBase}/2026/07/3-1-600x900.webp` },
];
const roomPageContent = [
  { id: "diplomatic-suite", name: "The Diplomatic Suite", shortName: "Diplomatic Suite", price: 150_000, guests: 3, sizeSqft: 1162, size: "1,162 ft²", bathrooms: "2 Bathrooms", image: `${imageBase}/2023/05/IMG_1535-scaled.webp`, description: "Experience the height of comfort, privacy, and luxury in our Diplomatic Suite — a spacious apartment-style accommodation designed for distinguished guests. Featuring a separate sitting room, multiple entertainment areas, dedicated Wi-Fi, and premium modern amenities throughout, the suite offers the perfect setting for relaxation, hosting, or extended stays. Thoughtfully designed with both elegance and functionality in mind, it delivers a truly elevated hospitality experience." },
  { id: "deluxe-executive", name: "Deluxe Executive", shortName: "Deluxe Executive", price: 120_000, guests: 3, sizeSqft: 560, size: "560 ft²", bathrooms: "1 Bathroom", image: `${imageBase}/2023/05/IMG_3262-1-scaled.webp`, description: "Crafted for guests who appreciate premium comfort and productivity, the Deluxe Executive Room delivers a sophisticated hospitality experience with generous space and refined finishing. Featuring a dedicated work area, comfortable lounge seating, modern entertainment, and high-speed dedicated Wi-Fi, the room is perfectly suited for business travelers and guests who enjoy a more executive atmosphere. Elegant, functional, and exceptionally comfortable." },
  { id: "deluxe-room", name: "Deluxe Room", shortName: "Deluxe Room", price: 80_000, guests: 3, sizeSqft: 480, size: "480 ft²", bathrooms: "1 Bathroom", image: `${imageBase}/2026/05/OFI0807-scaled.webp`, description: "Spacious, refined, and designed for elevated comfort, the Deluxe Room offers a more relaxing experience for guests who desire extra room to unwind. With upgraded furnishings, modern amenities, dedicated Wi-Fi, complimentary Netflix, and a comfortable sitting or workspace area, it balances style and functionality for business and leisure stays." },
  { id: "standard-room", name: "Standard Room", shortName: "Standard Room", price: 60_000, guests: 2, sizeSqft: 456, size: "456 ft²", bathrooms: "1 Bathroom", image: `${imageBase}/2023/05/IMG_1509-1200x900.webp`, description: "Designed for comfort, convenience, and great value, our Standard Room is an ideal choice for solo travelers and couples seeking a relaxing stay without compromise. Thoughtfully equipped with dedicated Wi-Fi, air conditioning, Smart TV access with Netflix, and cozy bedding, it offers everything you need for a comfortable stay." },
  { id: "classic-room", name: "Classic Room", shortName: "Classic Room", price: 40_000, guests: 2, sizeSqft: 456, size: "456 ft²", bathrooms: "1 Bathroom", image: `${imageBase}/2026/05/IMG_1736-1200x900.webp`, description: "Comfortable, practical, and budget-friendly, the Classic Room is perfect for guests seeking a simple yet relaxing stay. Designed with essential modern comforts including air conditioning, dedicated Wi-Fi, and a Smart TV, it delivers excellent value without sacrificing convenience. Ideal for short stays, solo travelers, or couples who appreciate affordability with style." },
];
const roomPageAmenities = [
  ["⌁", "Wifi & Internet", "Dedicated high-speed connectivity throughout your stay."],
  ["❄", "Air Conditioning", "A cool, comfortable retreat after a day in Auchi."],
  ["▣", "Smart TV", "Relax with Smart TV entertainment and Netflix access."],
  ["♨", "Room Services", "Enjoy meals and drinks delivered to your room."],
  ["✧", "Laundry Services", "Keep your wardrobe fresh during your stay."],
  ["☕", "Breakfast in Bed", "Start your morning with refreshments in your room."],
];
const toDateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shiftDate = (date: Date, days: number) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };

function PublicSite() {
  const isRoomsPage = window.location.pathname.replace(/\/+$/, "") === "/rooms";
  const isFacilitiesPage = window.location.pathname.replace(/\/+$/, "") === "/facilities";
  const isRestaurantPage = window.location.pathname.replace(/\/+$/, "") === "/our-restaurant";
  const isNewYorkerPage = window.location.pathname.replace(/\/+$/, "") === "/newyorker-by-regal";
  const isLavishRelaxationPage = window.location.pathname.replace(/\/+$/, "") === "/lavish-relaxation";
  const isAboutPage = window.location.pathname.replace(/\/+$/, "") === "/about-us";
  const isContactPage = window.location.pathname.replace(/\/+$/, "") === "/contact";
  const isGalleryPage = window.location.pathname.replace(/\/+$/, "") === "/gallery";
  const isCheckoutPage = window.location.pathname.replace(/\/+$/, "") === "/checkout";
  const isStandalonePage = isRoomsPage || isFacilitiesPage || isRestaurantPage || isNewYorkerPage || isLavishRelaxationPage || isAboutPage || isContactPage || isGalleryPage || isCheckoutPage;
  const sectionHref = (id: string) => isStandalonePage ? `/#${id}` : `#${id}`;
  const [rooms, setRooms] = useState(fallbackRooms);
  const [publicMedia, setPublicMedia] = useState<PublicHotelMedia[]>([]);
  const [siteAppearance, setSiteAppearance] = useState<RuntimeAppearance>({ accentColor: "#b99a5e", darkColor: "#080808", seasonalDecorationsEnabled: false, seasonalTheme: "christmas" });
  const [siteSettingsRevision, setSiteSettingsRevision] = useState(0);
  const logo = siteConfig.hotel.logoUrl || `${imageBase}/2026/05/regalempirelogo_nobg-255x255.webp`;
  const [roomSlide, setRoomSlide] = useState(0);
  const [roomPhotoIndex, setRoomPhotoIndex] = useState(0);
  const [roomVideoOpen, setRoomVideoOpen] = useState(false);
  const [activeTestimonial, setActiveTestimonial] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [checkIn, setCheckIn] = useState(() => getSavedStaySearch()?.checkIn ?? toDateValue(new Date()));
  const [checkOut, setCheckOut] = useState(() => getSavedStaySearch()?.checkOut ?? toDateValue(shiftDate(new Date(), 1)));
  const [activeDateField, setActiveDateField] = useState<"checkIn" | "checkOut" | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(() => { const today = new Date(); return new Date(today.getFullYear(), today.getMonth(), 1); });
  const availabilityRef = useRef<HTMLFormElement>(null);
  const facilityListRef = useRef<HTMLDivElement>(null);
  const [guestCount, setGuestCount] = useState(() => getSavedStaySearch()?.adults ?? "1");
  const [guestChildren, setGuestChildren] = useState(() => getSavedStaySearch()?.children ?? 0);
  const [bookingCart, setBookingCart] = useState<CartRoom[]>(getSavedStayCart);
  const [roomGuestDraft, setRoomGuestDraft] = useState<StayGuest>(emptyGuest);
  const [roomStayDraft, setRoomStayDraft] = useState({ checkIn, checkOut, adults: Number(guestCount), children: guestChildren });
  const [guestModalMessage, setGuestModalMessage] = useState("");
  const [checkingRoomDates, setCheckingRoomDates] = useState(false);
  const [guestDetailsOpen, setGuestDetailsOpen] = useState(false);
  const [pendingRoom, setPendingRoom] = useState<Room | null>(null);
  const guestPickerRef = useRef<HTMLDetailsElement>(null);
  const [availabilityMessage, setAvailabilityMessage] = useState("");
  const [availabilityByType, setAvailabilityByType] = useState<Record<string, AvailabilityItem>>({});
  const roomCatalogSignature = rooms.map((room) => room.id).join("|");
  const activeCarouselRoom = rooms[roomSlide % rooms.length] ?? fallbackRooms[0];
  const previousCarouselRoom = rooms[(roomSlide - 1 + rooms.length) % rooms.length] ?? fallbackRooms[0];
  const nextCarouselRoom = rooms[(roomSlide + 1) % rooms.length] ?? fallbackRooms[0];
  const activeRoomImages = activeCarouselRoom.imageUrls?.length ? activeCarouselRoom.imageUrls : [activeCarouselRoom.imageUrl];

  useEffect(() => {
    const pageTitle = isRoomsPage ? "Rooms" : isFacilitiesPage ? "Facilities" : isRestaurantPage ? "Our Restaurant" : isNewYorkerPage ? "NewYorker by Regal" : isLavishRelaxationPage ? "Lavish Relaxation" : isAboutPage ? "About Us" : isContactPage ? "Contact Us" : isGalleryPage ? "Gallery" : siteConfig.hotel.name;
    document.title = `${isCheckoutPage ? "Checkout" : pageTitle} | ${siteConfig.hotel.name}`;
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
    }
    canonical.href = new URL(window.location.pathname, `${siteConfig.siteUrl}/`).toString();
  }, [isRoomsPage, isFacilitiesPage, isRestaurantPage, isNewYorkerPage, isLavishRelaxationPage, isAboutPage, isContactPage, isGalleryPage, isCheckoutPage, siteSettingsRevision]);

  useEffect(() => {
    fetch(`${siteConfig.apiBaseUrl}/site-settings`, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { profile?: Parameters<typeof applyPublicSiteSettings>[0]; links?: Parameters<typeof applyPublicSiteSettings>[1]; appearance?: RuntimeAppearance; media?: PublicHotelMedia[] };
      applyPublicSiteSettings(result.profile ?? null, result.links ?? null);
      applySiteAppearance(result.appearance ?? null);
      setSiteAppearance((current) => ({ ...current, ...(result.appearance ?? {}) }));
      setPublicMedia(result.media ?? []);
      setSiteSettingsRevision((revision) => revision + 1);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    fetch(`${siteConfig.apiBaseUrl}/rooms`).then(async (res) => {
      if (!res.ok) return;
      const data = await res.json() as Room[];
      if (data.length) {
        setRooms(data);
        const featuredRoomIndex = data.findIndex((room) => room.imageUrls?.some((image) => image.startsWith("/api/media/rooms/")));
        if (featuredRoomIndex >= 0) setRoomSlide(featuredRoomIndex);
      }
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!isRoomsPage || !rooms.length) return;
    const saved = getSavedStaySearch();
    if (!saved) return;
    const params = new URLSearchParams({ checkIn: saved.checkIn, checkOut: saved.checkOut, adults: saved.adults, children: String(saved.children), rooms: "1" });
    fetch(`${siteConfig.apiBaseUrl}/availability?${params}`).then(async (response) => {
      const result = await response.json() as { results?: AvailabilityItem[] };
      if (response.ok) setAvailabilityByType(Object.fromEntries((result.results ?? []).map((item) => [item.roomTypeId, item])));
    }).catch(() => undefined);
  }, [isRoomsPage, roomCatalogSignature]);

  useEffect(() => { setRoomPhotoIndex(0); }, [roomSlide]);

  useEffect(() => {
    const list = facilityListRef.current;
    if (!list) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>(".facility-row"));
    if (!("IntersectionObserver" in window)) {
      rows.forEach((row) => row.classList.add("is-visible"));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.18, rootMargin: "0px 0px -5% 0px" });
    rows.forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const updateHeader = () => {
      setScrolled(window.scrollY > 120);
      setShowBackToTop(window.scrollY > 420);
    };
    window.addEventListener("scroll", updateHeader, { passive: true });
    updateHeader();
    return () => window.removeEventListener("scroll", updateHeader);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  useEffect(() => {
    if (!roomVideoOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setRoomVideoOpen(false); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [roomVideoOpen]);

  useEffect(() => {
    if (!activeDateField) return;
    const closeOutside = (event: PointerEvent) => {
      if (!availabilityRef.current?.contains(event.target as Node)) setActiveDateField(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setActiveDateField(null); };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [activeDateField]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (guestPickerRef.current?.open && !guestPickerRef.current.contains(event.target as Node)) guestPickerRef.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && guestPickerRef.current?.open) {
        guestPickerRef.current.open = false;
        guestPickerRef.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const calendarMonths = [calendarMonth, new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1)];
  const getCalendarDays = (month: Date) => {
    const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (firstDay.getDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, index) => shiftDate(firstDay, index - offset));
  };
  const todayValue = toDateValue(new Date());

  function selectBookingDate(value: string) {
    if (activeDateField === "checkIn") {
      setCheckIn(value);
      if (value >= checkOut) setCheckOut(toDateValue(shiftDate(new Date(`${value}T00:00:00`), 1)));
      setActiveDateField("checkOut");
      setCalendarMonth(new Date(`${value}T00:00:00`));
      return;
    }
    if (activeDateField === "checkOut" && value > checkIn) {
      setCheckOut(value);
      setActiveDateField(null);
    }
  }

  function checkAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    localStorage.setItem(staySearchStorageKey, JSON.stringify({ checkIn, checkOut, adults: guestCount, children: guestChildren } satisfies SavedStaySearch));
    window.location.href = "/rooms/";
  }

  function addRoomToCart(room: Room) {
    if (bookingCart.some((item) => item.id === room.id)) {
      setAvailabilityMessage(`${room.name} is already in your stay. Choose another room type to add a room.`);
      return;
    }
    if (!availabilityByType[room.id]?.available) {
      const status = availabilityByType[room.id];
      setAvailabilityMessage(status?.reason === "no_inventory" ? `${room.name} has no physical rooms set up in the hotel inventory yet.` : status?.reason === "guest_capacity" ? `${room.name} cannot accommodate the guest count selected.` : "This room type is fully booked for the selected dates. Try another date range.");
      return;
    }
    const existing = bookingCart.find((item) => item.id === room.id);
    setPendingRoom(room);
    setRoomGuestDraft(existing?.guest ?? emptyGuest);
    setRoomStayDraft(existing ? { checkIn: existing.checkIn, checkOut: existing.checkOut, adults: existing.adults, children: existing.children } : { checkIn, checkOut, adults: Number(guestCount), children: guestChildren });
    setGuestModalMessage("");
    setGuestDetailsOpen(true);
  }

  function saveRoomToCart(room: Room, guest: StayGuest, visit: { checkIn: string; checkOut: string; adults: number; children: number }) {
    const currentCart = getSavedStayCart();
    if (currentCart.some((item) => item.id === room.id)) {
      setAvailabilityMessage(`${room.name} is already in your stay. Choose another room type to add a room.`);
      setGuestDetailsOpen(false);
      setPendingRoom(null);
      return;
    }
    const cartRoom: CartRoom = { id: room.id, name: room.name, priceNaira: room.priceNaira, maxGuests: room.maxGuests, sizeSqft: room.sizeSqft, imageUrl: room.imageUrl, description: room.description, guest, ...visit };
    const nextCart = [...currentCart, cartRoom];
    localStorage.setItem(stayCartStorageKey, JSON.stringify(nextCart));
    localStorage.setItem(staySearchStorageKey, JSON.stringify({ checkIn, checkOut, adults: guestCount, children: guestChildren } satisfies SavedStaySearch));
    setBookingCart(nextCart);
    window.location.href = "/checkout/";
  }

  async function submitGuestDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingRoom || !roomStayDraft.checkIn || roomStayDraft.checkOut <= roomStayDraft.checkIn) {
      setGuestModalMessage("Choose a check-out date after the check-in date.");
      return;
    }
    setCheckingRoomDates(true);
    setGuestModalMessage("Confirming this room is available for the selected dates…");
    try {
      const params = new URLSearchParams({ checkIn: roomStayDraft.checkIn, checkOut: roomStayDraft.checkOut, adults: String(roomStayDraft.adults), children: String(roomStayDraft.children), rooms: "1" });
      const response = await fetch(`${siteConfig.apiBaseUrl}/availability?${params}`);
      const result = await response.json() as { results?: AvailabilityItem[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Room availability could not be confirmed.");
      const status = (result.results ?? []).find((item) => item.roomTypeId === pendingRoom.id);
      if (!status?.available) {
        setGuestModalMessage(status?.reason === "no_inventory" ? "This room category has no physical rooms in the hotel inventory yet." : status?.reason === "guest_capacity" ? "This room cannot accommodate the selected guest count." : "This room is not available for those dates. Please choose another date range.");
        return;
      }
    const guest = { name: roomGuestDraft.name.trim(), email: roomGuestDraft.email.trim(), phone: roomGuestDraft.phone.trim() };
    setGuestDetailsOpen(false);
      saveRoomToCart(pendingRoom, guest, roomStayDraft);
    setPendingRoom(null);
    } catch (error) {
      setGuestModalMessage(error instanceof Error ? error.message : "Room availability could not be confirmed.");
    } finally {
      setCheckingRoomDates(false);
    }
  }

  const heroVideo = publicMedia.find((item) => item.mediaType === "hero" && /\.(?:mp4|webm)(?:\?|$)/i.test(item.url));
  const heroImage = publicMedia.find((item) => item.mediaType === "hero" && !/\.(?:mp4|webm)(?:\?|$)/i.test(item.url));
  const heroMedia = heroVideo ?? heroImage;
  const heroPoster = heroImage?.url ?? facilities[0].image;
  const seasonMotif = siteAppearance.seasonalTheme === "christmas" ? ["🎄", "💡", "✨", "❤️", "🎄"] : siteAppearance.seasonalTheme === "easter" ? ["🐰", "🥚", "🌷", "🐣", "✿"] : siteAppearance.seasonalTheme === "salah" ? ["🌙", "🏮", "✨", "🕌", "🏮"] : siteAppearance.seasonalTheme === "valentines" ? ["❤️", "🌹", "💌", "💕", "🌹"] : ["🎭", "🎃", "🕸️", "🦇", "🎭"];
  return <>
    <div className={`contact-bar${menuOpen ? " is-hidden" : ""}${isCheckoutPage ? " checkout-contact-bar" : ""}`}><a href={siteConfig.links.maps} target="_blank" rel="noreferrer">{siteConfig.hotel.addressShort}</a><div className="contact-right"><a href={`tel:${siteConfig.hotel.primaryPhone}`}>TEL: {siteConfig.hotel.primaryPhoneDisplay}</a><a href={`tel:${siteConfig.hotel.secondaryPhone}`}>{siteConfig.hotel.secondaryPhoneDisplay}</a><div className="social-links"><a href={siteConfig.links.facebook} aria-label="Facebook" title="Facebook" target="_blank" rel="noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073c0 6.019 4.388 11.006 10.125 11.854v-8.385H7.078v-3.469h3.047V9.428c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.975h-1.513c-1.491 0-1.956.931-1.956 1.886v2.245h3.328l-.532 3.469h-2.796v8.385C19.612 23.079 24 18.092 24 12.073Z" /></svg></a><a href={siteConfig.links.tiktok} aria-label="TikTok" title="TikTok" target="_blank" rel="noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.9 2.9 0 0 1-2.9 2.9 2.9 2.9 0 1 1 2.9-2.9c0-.2-.02-.4-.06-.59V11.5a6.35 6.35 0 1 0 3.52 5.69V9.38a8.2 8.2 0 0 0 4.8 1.54V7.47a4.85 4.85 0 0 1-1.04-.78Z" /></svg></a><a href={siteConfig.links.instagram} aria-label="Instagram" title="Instagram" target="_blank" rel="noreferrer"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle className="social-icon-dot" cx="18" cy="6.5" r="1" /></svg></a></div></div></div>
    <header className={`site-header${scrolled ? " is-scrolled" : ""}${isCheckoutPage ? " checkout-header" : ""}`}>
      <button className={`menu-trigger${menuOpen ? " is-open" : ""}`} onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="full-navigation"><span /><span /><span /></button>
      <nav className="primary-menu" aria-label="Primary navigation" data-tour="public-navigation">
        <a className={!isRoomsPage && !isCheckoutPage ? "current" : ""} href={sectionHref("home")}>HOME</a><a className={isRoomsPage ? "current" : ""} href="/rooms/">ROOMS</a>
        <details className={`nav-dropdown${isFacilitiesPage || isRestaurantPage || isNewYorkerPage || isLavishRelaxationPage ? " current" : ""}`} onMouseEnter={(event) => { event.currentTarget.open = true; }} onMouseLeave={(event) => { event.currentTarget.open = false; }}>
          <summary>FACILITIES <span>⌄</span></summary>
          <div className="dropdown-panel"><a href="/facilities/">Facilities</a><a href="/our-restaurant/">Our Restaurant</a><a href="/newyorker-by-regal/">NewYorker by Regal</a><a href="/lavish-relaxation/">Lavish Relaxation</a></div>
        </details>
        <details className={`nav-dropdown${isAboutPage || isContactPage || isGalleryPage ? " current" : ""}`} onMouseEnter={(event) => { event.currentTarget.open = true; }} onMouseLeave={(event) => { event.currentTarget.open = false; }}>
          <summary>ABOUT US <span>⌄</span></summary>
          <div className="dropdown-panel"><a href="/about-us/">About Us</a><a href="/contact/">Contact</a><a href="/gallery/">Gallery</a></div>
        </details>
      </nav>
      <a className="logo-link" href={sectionHref("home")} aria-label="Regal Empire Luxury Hotel home"><img src={logo} alt="Regal Empire Luxury Hotel" /></a>
      <div className="header-actions">{bookingCart.length > 0 && <a className="header-cart" href="/checkout/" aria-label={`View your cart with ${bookingCart.length} room${bookingCart.length === 1 ? "" : "s"}`} title="View your cart"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 4h2l2.1 10.1a2 2 0 0 0 2 1.6h8.1a2 2 0 0 0 1.9-1.5L21 8H7M10 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" /></svg><span className="header-cart-count">{bookingCart.length}</span></a>}{!isCheckoutPage && <button className="header-book" data-tour="gallery-booking" onClick={() => isRoomsPage ? document.getElementById("rooms-collection")?.scrollIntoView({ behavior: "smooth" }) : isFacilitiesPage ? document.getElementById("facility-booking")?.scrollIntoView({ behavior: "smooth" }) : isRestaurantPage ? document.getElementById("restaurant-reservations")?.scrollIntoView({ behavior: "smooth" }) : isNewYorkerPage ? document.getElementById("poolside-reservations")?.scrollIntoView({ behavior: "smooth" }) : isLavishRelaxationPage ? document.getElementById("relaxation-booking")?.scrollIntoView({ behavior: "smooth" }) : isAboutPage ? document.getElementById("about-booking")?.scrollIntoView({ behavior: "smooth" }) : isContactPage ? document.getElementById("contact-form")?.scrollIntoView({ behavior: "smooth" }) : isGalleryPage ? document.getElementById("gallery-grid")?.scrollIntoView({ behavior: "smooth" }) : document.getElementById("booking")?.scrollIntoView({ behavior: "smooth" })}>Book Now</button>}</div>
      <nav id="full-navigation" className={menuOpen ? "site-menu open" : "site-menu"} aria-label="Full navigation" aria-hidden={!menuOpen}>
        <button type="button" className="menu-close" onPointerDown={() => setMenuOpen(false)} onClick={() => setMenuOpen(false)} aria-label="Close menu"><span aria-hidden="true">×</span></button>
        <div className="menu-topline">
          <a className="menu-address" href={siteConfig.links.maps} target="_blank" rel="noreferrer">{siteConfig.hotel.addressShort}</a>
          <div className="menu-contact"><a href={`tel:${siteConfig.hotel.primaryPhone}`}>{siteConfig.hotel.primaryPhoneDisplay}</a><a href={`tel:${siteConfig.hotel.secondaryPhone}`}>{siteConfig.hotel.secondaryPhoneDisplay}</a><a href={`mailto:${siteConfig.hotel.email}`}>{siteConfig.hotel.email.toUpperCase()}</a></div>
          <div className="menu-socials" aria-label="Social media"><a href={siteConfig.links.facebook} aria-label="Facebook" target="_blank" rel="noreferrer">f</a><a href={siteConfig.links.tiktok} aria-label="TikTok" target="_blank" rel="noreferrer">♪</a><a href={siteConfig.links.instagram} aria-label="Instagram" target="_blank" rel="noreferrer">◎</a></div>
        </div>
        <div className="menu-content">
          <div className="menu-feature"><img src={facilities[0].image} alt={`The grand lobby at ${siteConfig.hotel.name}`} /><div><span>{siteConfig.hotel.name.toUpperCase()}</span><p>A sanctuary of bespoke luxury in Auchi.</p><a href={siteConfig.links.maps} target="_blank" rel="noreferrer">VIEW LOCATION <b>↗</b></a></div></div>
          <div className="menu-links">
            <a href={sectionHref("home")} onClick={() => setMenuOpen(false)}><span className="menu-index">01</span> HOME</a>
            <a href="/rooms/" onClick={() => setMenuOpen(false)}><span className="menu-index">02</span> ROOMS</a>
            <details className="menu-group">
              <summary><span><span className="menu-index">03</span> <a href="/facilities/" onClick={() => setMenuOpen(false)}>FACILITIES</a></span><span className="menu-chevron">⌄</span></summary>
              <div className="menu-sub-links"><a href="/our-restaurant/" onClick={() => setMenuOpen(false)}>Our Restaurant</a><a href="/newyorker-by-regal/" onClick={() => setMenuOpen(false)}>NewYorker by Regal</a><a href="/lavish-relaxation/" onClick={() => setMenuOpen(false)}>Lavish Relaxation</a></div>
            </details>
            <details className="menu-group">
              <summary><span><span className="menu-index">04</span> <a href="/about-us/" onClick={() => setMenuOpen(false)}>ABOUT US</a></span><span className="menu-chevron">⌄</span></summary>
              <div className="menu-sub-links"><a href="/about-us/" onClick={() => setMenuOpen(false)}>About Us</a><a href="/contact/" onClick={() => setMenuOpen(false)}>Contact</a><a href="/gallery/" onClick={() => setMenuOpen(false)}>Gallery</a></div>
            </details>
            <a className="menu-availability" href={sectionHref("booking")} onClick={() => setMenuOpen(false)}>CHECK AVAILABILITY <span>↗</span></a>
          </div>
        </div>
      </nav>
      {menuOpen && <button className="menu-shade" onClick={() => setMenuOpen(false)} aria-label="Close navigation" />}
    </header>
    {siteAppearance.seasonalDecorationsEnabled && <div className={`seasonal-site-decoration seasonal-${siteAppearance.seasonalTheme ?? "christmas"}`} aria-hidden="true">{seasonMotif.map((symbol, index) => <span key={`${symbol}-${index}`}>{symbol}</span>)}</div>}

    <main>
      {isCheckoutPage ? <CheckoutLandingPage /> : isAboutPage ? <AboutLandingPage /> : isContactPage ? <ContactLandingPage /> : isGalleryPage ? <GalleryLandingPage media={publicMedia} /> : isNewYorkerPage ? <NewYorkerLandingPage /> : isLavishRelaxationPage ? <LavishRelaxationLandingPage /> : isRestaurantPage ? <RestaurantLandingPage /> : isFacilitiesPage ? <FacilitiesLandingPage /> : isRoomsPage ? <RoomsLandingPage rooms={rooms} cartRoomIds={bookingCart.map((room) => room.id)} availability={availabilityByType} onBook={addRoomToCart} /> : <>
      <section className="hero" id="home">
        {heroVideo ? <video className="hero-video" autoPlay muted loop playsInline preload="metadata" poster={heroPoster} aria-hidden="true"><source src={heroVideo.url} type={heroVideo.url.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4"} /></video> : heroMedia ? <img className="hero-video hero-image" src={heroPoster} alt="" /> : <video className="hero-video" autoPlay muted loop playsInline preload="auto" poster={heroPoster} aria-hidden="true"><source src={`${imageBase}/2026/07/homepage-video12.mp4`} type="video/mp4" /></video>}
        <div className="hero-video-shade" />
        <div className="hero-copy"><p className="hero-welcome">WELCOME TO REGAL EMPIRE LUXURY HOTEL</p><h1>Redefining Hospitality and Excellence Based Luxury</h1></div>
        <form className="availability" id="booking" ref={availabilityRef} onSubmit={checkAvailability}>
          {(["checkIn", "checkOut"] as const).map((field) => {
            const isCheckIn = field === "checkIn";
            const dateValue = isCheckIn ? checkIn : checkOut;
            const open = activeDateField === field;
            return <div className={`booking-field date-field${open ? " is-active" : ""}`} key={field}>
              <span className="field-label">{isCheckIn ? "Check In" : "Check Out"}</span>
              <button type="button" data-tour={isCheckIn ? "home-check-in" : undefined} className="booking-value" aria-label={`${isCheckIn ? "Check In" : "Check Out"}: ${dateValue}`} aria-expanded={open} onClick={() => { setActiveDateField(field); const date = new Date(`${dateValue}T00:00:00`); setCalendarMonth(new Date(date.getFullYear(), date.getMonth(), 1)); }}>
                <span>{dateValue}</span><span className="booking-chevron" aria-hidden="true">⌄</span>
              </button>
              {open && <div className="date-picker-popover" role="dialog" aria-label={`${isCheckIn ? "Check In" : "Check Out"} calendar`}>
                <div className="calendar-heading">
                  <button type="button" className="calendar-prev" aria-label="Previous month" disabled={calendarMonth.getFullYear() === new Date().getFullYear() && calendarMonth.getMonth() === new Date().getMonth()} onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}>‹</button>
                  <div className="calendar-month-labels">{calendarMonths.map((month) => <strong key={month.toISOString()}>{new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" }).format(month)}</strong>)}</div>
                  <button type="button" aria-label="Next month" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}>›</button>
                </div>
                <div className="calendar-months">{calendarMonths.map((month) => <div className="calendar-month" key={month.toISOString()}><div className="calendar-weekdays">{"Mon Tue Wed Thu Fri Sat Sun".split(" ").map((day) => <span key={day}>{day}</span>)}</div><div className="calendar-days">{getCalendarDays(month).map((day) => {
                  const value = toDateValue(day);
                  const disabled = value < todayValue || (!isCheckIn && value <= checkIn);
                  const inRange = value >= checkIn && value <= checkOut;
                  const classNames = ["calendar-day", day.getMonth() !== month.getMonth() ? "outside-month" : "", inRange ? "in-range" : "", value === checkIn ? "range-start" : "", value === checkOut ? "range-end" : "", value === todayValue ? "is-today" : ""].filter(Boolean).join(" ");
                  return <button type="button" key={value} className={classNames} disabled={disabled} aria-pressed={value === dateValue} onClick={() => selectBookingDate(value)}>{day.getDate()}</button>;
                })}</div></div>)}</div>
              </div>}
            </div>;
          })}
          <details className="booking-field guest-field" ref={guestPickerRef} data-tour="home-guests">
            <summary className="guest-summary"><span className="field-label">Guests</span><span className="booking-value guest-value"><span>{guestCount} {Number(guestCount) === 1 ? "Adult" : "Adults"}, {guestChildren} {guestChildren === 1 ? "Child" : "Children"}</span><span className="booking-chevron" aria-hidden="true">⌄</span></span></summary>
            <div className="guest-picker">
              <div className="guest-picker-row"><span>Adults</span><div className="guest-stepper"><button type="button" aria-label="Remove one adult" disabled={Number(guestCount) <= 1} onClick={() => setGuestCount((value) => String(Math.max(1, Number(value) - 1)))}>−</button><output>{guestCount}</output><button type="button" aria-label="Add one adult" onClick={() => setGuestCount((value) => String(Math.min(50, Number(value) + 1)))}>+</button></div></div>
              <div className="guest-picker-row"><span>Children</span><div className="guest-stepper"><button type="button" aria-label="Remove one child" disabled={guestChildren <= 0} onClick={() => setGuestChildren((value) => Math.max(0, value - 1))}>−</button><output>{guestChildren}</output><button type="button" aria-label="Add one child" onClick={() => setGuestChildren((value) => Math.min(50, value + 1))}>+</button></div></div>
            </div>
          </details>
          <button type="submit" data-tour="home-check-availability">Check Availability</button>
        </form>
      </section>

      <section className="story section-wrap" id="story">
        <div className="story-photos"><img className="story-photo-main" src={`${imageBase}/2026/05/OFI0870-768x512.webp`} alt="The interiors of Regal Empire Luxury Hotel" /><img className="story-photo-small" src={`${imageBase}/2026/05/OFI0800-768x512.webp`} alt="A welcoming view inside Regal Empire" /><span className="story-photo-label">REGAL EMPIRE · AUCHI</span></div>
        <div className="story-copy"><p className="section-kicker">EXPERIENCE REGAL EMPIRE</p><h2>A Sanctuary of<br /><em>Bespoke Luxury</em></h2><p>Regal Empire Luxury Hotel is not just a place to stay, it is an experience crafted for the discerning traveler. We blend world-class amenities with the genuine warmth of indigenous hospitality, ensuring that every moment of your visit is memorable, relaxing, and truly exceptional.</p><p>From the moment you arrive, you will be enveloped in an atmosphere of elegance, attentiveness, and refined luxury, the kind you expect from a five-star property, delivered with an authentic Nigerian soul.</p><a className="gold-link" href="#facilities">Discover Our Story <span>↗</span></a></div>
      </section>

      <section className="room-film-section" aria-label="Discover Regal Empire rooms" style={{ backgroundImage: `linear-gradient(0deg,rgba(5,5,5,.42),rgba(5,5,5,.42)),url(${imageBase}/2026/05/OFI0807-scaled.webp)` }}>
        <button className="room-film-play" type="button" aria-label="Play the Regal Empire room video" onClick={() => setRoomVideoOpen(true)}>
          <svg viewBox="0 0 64 72" aria-hidden="true"><path d="M3.1 1.45 61.7 36.86 1.7 69.85 3.1 1.45Z" /></svg>
        </button>
      </section>
      <section className="rooms-section patterned" id="rooms">
        <div className="section-title"><p className="section-kicker">VIEW OUR EXQUISITE ROOMS</p><h2>A Room Designed for Every Desire</h2></div>
        {availabilityMessage && <p className="availability-note" role="status">{availabilityMessage}</p>}
        {Object.keys(availabilityByType).length > 0 && <div className="availability-room-results" aria-label="Available room types">{rooms.filter((room) => availabilityByType[room.id]?.available).map((room) => {
          const alreadyAdded = bookingCart.some((item) => item.id === room.id);
          return <article className="availability-room-card" key={room.id}><img src={room.imageUrl} alt={room.name} /><div><p className="section-kicker">{alreadyAdded ? "ALREADY IN CART" : "AVAILABLE FOR YOUR STAY"}</p><h3>{room.name}</h3><span>₦{Number(room.priceNaira).toLocaleString("en-NG")} <small>/ NIGHT</small></span><button type="button" disabled={alreadyAdded} onClick={() => addRoomToCart(room)}>{alreadyAdded ? "ALREADY IN CART" : "BOOK NOW"} <b>{alreadyAdded ? "✓" : "↗"}</b></button></div></article>;
        })}</div>}
        {activeCarouselRoom && <div className="room-carousel" aria-roledescription="carousel" aria-label="Hotel rooms">
          <div className="room-carousel-stage">
            <button className="room-peek room-peek-prev" type="button" aria-label={`Show ${previousCarouselRoom.name}`} onClick={() => setRoomSlide((slide) => (slide - 1 + rooms.length) % rooms.length)}><img src={previousCarouselRoom.imageUrls?.[0] ?? previousCarouselRoom.imageUrl} alt="" loading="lazy" /><span className="room-peek-label"><b>{previousCarouselRoom.name}</b><small>₦{Number(previousCarouselRoom.priceNaira).toLocaleString("en-NG")} / Night</small></span></button>
            <div className="room-center-image" key={activeCarouselRoom.id}><img src={activeRoomImages[roomPhotoIndex % activeRoomImages.length]} alt={`${activeCarouselRoom.name} at Regal Empire Luxury Hotel`} loading="lazy" /><span className="room-price"><b>₦{Number(activeCarouselRoom.priceNaira).toLocaleString("en-NG")}</b><small>/ Night</small></span></div>
            <button className="room-peek room-peek-next" type="button" aria-label={`Show ${nextCarouselRoom.name}`} onClick={() => setRoomSlide((slide) => (slide + 1) % rooms.length)}><img src={nextCarouselRoom.imageUrls?.[0] ?? nextCarouselRoom.imageUrl} alt="" loading="lazy" /><span className="room-peek-label"><b>{nextCarouselRoom.name}</b><small>₦{Number(nextCarouselRoom.priceNaira).toLocaleString("en-NG")} / Night</small></span></button>
            <button className="room-carousel-arrow room-carousel-prev" type="button" aria-label="Previous room" onClick={() => setRoomSlide((slide) => (slide - 1 + rooms.length) % rooms.length)}>‹</button>
            <button className="room-carousel-arrow room-carousel-next" type="button" aria-label="Next room" onClick={() => setRoomSlide((slide) => (slide + 1) % rooms.length)}>›</button>
          </div>
          {activeRoomImages.length > 1 && <div className="room-carousel-thumbnails" aria-label={`${activeCarouselRoom.name} photos`}>{activeRoomImages.map((image, index) => <button type="button" key={image} aria-label={`Show photo ${index + 1}`} aria-pressed={roomPhotoIndex % activeRoomImages.length === index} onClick={() => setRoomPhotoIndex(index)}><img src={image} alt="" loading="lazy" /></button>)}</div>}
          <div className="room-card-body room-current-details" aria-live="polite"><p className="room-card-kicker">DESIGNED FOR COMFORT &amp; CONVENIENCE</p><h3>{activeCarouselRoom.name}</h3><p className="room-description">{activeCarouselRoom.description}</p>
            <ul className="room-facts">{(roomFeatures[activeCarouselRoom.name] ?? [`${activeCarouselRoom.sizeSqft} ft²`, `${activeCarouselRoom.maxGuests} Guests`, "1 Bed", "Free WIFI", "Air Conditioning"]).map((feature) => <li key={feature}><span className="room-fact-icon" aria-hidden="true">{roomFeatureIcon(feature)}</span>{feature}</li>)}</ul>
            {availabilityByType[activeCarouselRoom.id] && <p className={`room-availability-indicator${availabilityByType[activeCarouselRoom.id].available ? " is-available" : " is-unavailable"}`}>{availabilityByType[activeCarouselRoom.id].available ? `${availabilityByType[activeCarouselRoom.id].availableRooms} room${availabilityByType[activeCarouselRoom.id].availableRooms === 1 ? "" : "s"} available for your dates` : availabilityByType[activeCarouselRoom.id].reason === "no_inventory" ? "No physical rooms are set up in inventory for this category" : availabilityByType[activeCarouselRoom.id].reason === "guest_capacity" ? `This room fits up to ${activeCarouselRoom.maxGuests} guests` : "Fully booked for your selected dates"}</p>}
            <button className="room-book" disabled={bookingCart.some((room) => room.id === activeCarouselRoom.id)} onClick={() => availabilityByType[activeCarouselRoom.id]?.available ? addRoomToCart(activeCarouselRoom) : document.getElementById("booking")?.scrollIntoView({ behavior: "smooth" })}>{bookingCart.some((room) => room.id === activeCarouselRoom.id) ? "Already in Cart" : availabilityByType[activeCarouselRoom.id]?.available ? "Book Now" : "Check Your Dates"} <span>{bookingCart.some((room) => room.id === activeCarouselRoom.id) ? "✓" : "↗"}</span></button>
          </div>
        </div>}
      </section>

      <section className="dining-section" id="dining"><div className="dining-photo"><img src={`${imageBase}/2026/05/OFI0591-scaled.webp`} alt="Dining at Regal Empire" loading="lazy" /><img src={`${imageBase}/2026/05/OFI0577-scaled.webp`} alt="The NewYorker by Regal" loading="lazy" /></div><div className="dining-copy"><p className="section-kicker">BON APPÉTIT AT REGAL EMPIRE</p><h2>A Culinary Journey<br /><em>Fit for Royalty</em></h2><p>Our master chefs craft exceptional dishes that celebrate international cuisine alongside the rich flavors of local indigenous traditions. Enjoy elegant dining, handcrafted cocktails at Newyorker by Regal, our poolside bar, or the comfort of private in-suite dining. Seasonal menus. Signature cocktails. Unforgettable dining experiences.</p><a className="gold-link" href={`mailto:${siteConfig.hotel.email}?subject=Restaurant%20menu`}>Explore Menu <span>↗</span></a><img className="dining-detail" src={`${imageBase}/2026/05/OFI0584-scaled.webp`} alt="A closer view of the restaurant at Regal Empire" loading="lazy" /></div></section>

      <section className="facilities-section" id="facilities"><div className="facilities-heading"><p className="section-kicker">INTRODUCING OUR WORLD-CLASS FACILITIES</p><h2>Every Comfort. Every Indulgence. <em>Flawlessly Delivered.</em></h2></div><div className="facility-list" ref={facilityListRef}>{facilities.map((facility, index) => <article className={`facility-row ${index % 2 ? "reverse" : ""}`} key={facility.name}><div className="facility-photo"><img src={facility.image} alt={facility.name} loading="lazy" /></div><div className="facility-copy"><p className="section-kicker">{facility.name}</p><h3>{facility.heading}</h3><p>{facility.text}</p><a href="#booking" className="gold-link">Discover More <span>↗</span></a></div></article>)}</div></section>

      <section className="amenities-section patterned" id="amenities"><div className="section-title"><p className="section-kicker">EXPLORE OUR HOTEL AMENITIES</p><h2>We strive to provide our guests with<br /><em>luxury, comfort & tailor-made service.</em></h2></div><div className="amenity-grid">{amenities.map(([icon, title, text]) => <article className="amenity-card" key={title}><span>{icon}</span><h3>{title}</h3><p>{text}</p></article>)}</div></section>

      <section className="reviews-section" aria-label="Hotel video and guest testimonials"><div className="review-feature"><div className="review-video"><iframe src="https://www.youtube-nocookie.com/embed/gA9GlboORfQ?rel=0&playsinline=1" title="Hotel Reviews — Regal Empire Luxury Hotel" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div><div className="review-quote-panel"><div className="stars" aria-label="Rated 5 out of 5">★★★★★</div><blockquote key={activeTestimonial} className="review-quote"><p>“{testimonials[activeTestimonial].text}”</p><cite>{testimonials[activeTestimonial].name}<span> — {testimonials[activeTestimonial].location}</span></cite></blockquote><div className="review-dots" aria-label="Choose a guest testimonial">{testimonials.map((testimonial, index) => <button key={testimonial.name} type="button" aria-label={`Show ${testimonial.name}'s testimonial`} aria-pressed={activeTestimonial === index} onClick={() => setActiveTestimonial(index)} />)}</div></div></div></section>

      <section className="tour-section patterned" id="gallery"><div className="section-title"><p className="section-kicker">RESORTS AND TOURS</p><h2>Tourist Attractions in Our Land</h2><p>You are in a city where people are never bored. Immerse yourself in local art exhibitions, neighbourhood events, seasonal activities and numerous parks.</p></div><div className="tour-grid">{attractions.map((place) => <article className="tour-card" key={place.name}><img src={place.image} alt={place.name} loading="lazy" /><div><p className="section-kicker">{place.category}</p><h3>{place.name}</h3><p>{place.text}</p></div></article>)}</div></section>
      </>}
    </main>

    <footer className="site-footer" id="contact"><div className="footer-grid"><div className="footer-about"><img src={logo} alt={siteConfig.hotel.name} /><h2>{siteConfig.hotel.name}</h2><p>{siteConfig.hotel.name} is a premier luxury destination located at {siteConfig.hotel.address}. We blend world-class hospitality with authentic indigenous warmth, offering bespoke suites, fine dining, wellness, and curated Edo State experiences.</p></div><div><h3>Reach Out</h3><a href={`mailto:${siteConfig.hotel.email}`}>{siteConfig.hotel.email}</a><a href={`tel:${siteConfig.hotel.primaryPhone}`}>{siteConfig.hotel.primaryPhoneDisplay}</a><a href={`tel:${siteConfig.hotel.secondaryPhone}`}>{siteConfig.hotel.secondaryPhoneDisplay}</a><a href={siteConfig.links.maps} target="_blank" rel="noreferrer">Get Directions ↗</a></div><div><h3>Quick Links</h3><a href={sectionHref("home")}>Home</a><a href="/rooms/">Rooms</a><a href="/facilities/">Facilities</a><a href="/about-us/">About Us</a><a href="/contact/">Contact</a><a href="/gallery/">Gallery</a><a href="/our-restaurant/">Our Restaurant</a></div><div><h3>Stay Connected</h3><a href={siteConfig.links.facebook} target="_blank" rel="noreferrer">Facebook ↗</a><a href={siteConfig.links.instagram} target="_blank" rel="noreferrer">Instagram ↗</a><a href={siteConfig.links.tiktok} target="_blank" rel="noreferrer">TikTok ↗</a></div></div><div className="footer-bottom"><span>© {new Date().getFullYear()} {siteConfig.hotel.name}. All Rights Reserved.</span><div><a href={siteConfig.links.privacy}>Privacy Policy</a><a href={siteConfig.links.cancellation}>Cancellation Policy</a><a href={siteConfig.links.terms}>Terms & Conditions</a><a href={siteConfig.links.refunds}>Refund Policy</a></div></div></footer>

    {guestDetailsOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !checkingRoomDates) { setGuestDetailsOpen(false); setPendingRoom(null); } }}><section className="booking-modal guest-details-modal" role="dialog" aria-modal="true" aria-labelledby="guest-details-title"><button className="modal-close" type="button" aria-label="Close guest details" disabled={checkingRoomDates} onClick={() => { setGuestDetailsOpen(false); setPendingRoom(null); }}>×</button><p className="section-kicker">ROOM GUEST DETAILS</p><h2 id="guest-details-title">Who will stay in this room?</h2><p className="modal-price">{pendingRoom?.name ?? "Your selected room"} · set this room’s guests and visiting period</p><form onSubmit={submitGuestDetails}><div className="guest-modal-dates" data-tour="guest-modal-dates"><label>CHECK IN<input type="date" required min={toDateValue(new Date())} value={roomStayDraft.checkIn} onChange={(event) => { const nextCheckIn = event.target.value; setRoomStayDraft((current) => ({ ...current, checkIn: nextCheckIn, checkOut: current.checkOut <= nextCheckIn ? toDateValue(shiftDate(new Date(`${nextCheckIn}T00:00:00`), 1)) : current.checkOut })); }} /></label><label>CHECK OUT<input type="date" required min={roomStayDraft.checkIn ? toDateValue(shiftDate(new Date(`${roomStayDraft.checkIn}T00:00:00`), 1)) : toDateValue(shiftDate(new Date(), 1))} value={roomStayDraft.checkOut} onChange={(event) => setRoomStayDraft((current) => ({ ...current, checkOut: event.target.value }))} /></label></div><div className="guest-modal-dates guest-count-fields"><label>ADULTS<input type="number" required min="1" max={pendingRoom?.maxGuests ?? 10} value={roomStayDraft.adults} onChange={(event) => setRoomStayDraft((current) => ({ ...current, adults: Number(event.target.value) }))} /></label><label>CHILDREN<input type="number" required min="0" max={pendingRoom?.maxGuests ?? 10} value={roomStayDraft.children} onChange={(event) => setRoomStayDraft((current) => ({ ...current, children: Number(event.target.value) }))} /></label></div><div data-tour="guest-modal-details"><label>FULL NAME<input autoComplete="name" required value={roomGuestDraft.name} onChange={(event) => setRoomGuestDraft({ ...roomGuestDraft, name: event.target.value })} /></label><label>EMAIL ADDRESS<input type="email" autoComplete="email" required value={roomGuestDraft.email} onChange={(event) => setRoomGuestDraft({ ...roomGuestDraft, email: event.target.value })} /></label><label>PHONE NUMBER<input type="tel" autoComplete="tel" required value={roomGuestDraft.phone} onChange={(event) => setRoomGuestDraft({ ...roomGuestDraft, phone: event.target.value })} /></label></div>{guestModalMessage && <p className="modal-message" role="status">{guestModalMessage}</p>}<button className="modal-submit" type="submit" data-tour="guest-modal-proceed" disabled={checkingRoomDates}>{checkingRoomDates ? "CHECKING ROOM DETAILS…" : "PROCEED TO YOUR STAY"}</button></form></section></div>}
    {roomVideoOpen && <div className="room-video-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRoomVideoOpen(false); }}><section className="room-video-dialog" role="dialog" aria-modal="true" aria-label="Regal Empire room video"><button type="button" className="room-video-close" onClick={() => setRoomVideoOpen(false)} aria-label="Close room video">×</button><iframe src="https://www.youtube-nocookie.com/embed/zC2_OU5JeTM?autoplay=1&playsinline=1" title="Regal Empire Luxury Hotel room video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></section></div>}
    <nav className="floating-socials" aria-label="Connect with Regal Empire">
      <a className="floating-social instagram" href={siteConfig.links.instagram} target="_blank" rel="noreferrer" aria-label="Visit Regal Empire on Instagram">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5" /><circle cx="12" cy="12" r="4" /><circle className="instagram-dot" cx="17.7" cy="6.7" r="1" /></svg>
      </a>
      <a className="floating-social whatsapp" href="https://wa.me/2348163529281" target="_blank" rel="noreferrer" aria-label="Chat with Regal Empire on WhatsApp">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 11.7a8.2 8.2 0 0 1-12.1 7.2L3.4 20l1.2-4.5a8.2 8.2 0 1 1 15.6-3.8Z" /><path d="M9 8.3c.2-.4.4-.4.7-.4h.5c.2 0 .3.1.4.4l.7 1.7c.1.2 0 .4-.1.6l-.5.6c-.2.2-.2.4-.1.6.4.8 1.1 1.4 1.9 1.9.2.1.4.1.6-.1l.7-.8c.2-.2.3-.2.6-.1l1.7.8c.2.1.3.2.3.4 0 .3-.2 1-.7 1.4-.5.5-1.2.7-1.8.6-1-.1-2.3-.7-3.5-1.7-1-.9-1.8-2-2-2.7-.3-.9-.1-1.7.3-2.3Z" /></svg>
      </a>
    </nav>
    <button className={`back-to-top${showBackToTop ? " is-visible" : ""}`} type="button" aria-label="Back to top" tabIndex={showBackToTop ? 0 : -1} onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" /></svg>
    </button>
  </>;
}

function CheckoutLandingPage() {
  const [cart, setCart] = useState<CartRoom[]>(getSavedStayCart);
  const [methods, setMethods] = useState<Array<{ code: string; name: string; available: boolean }>>([]);
  const [selectedMethod, setSelectedMethod] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmedReference, setConfirmedReference] = useState("");
  const [confirmedReceipt, setConfirmedReceipt] = useState<CheckoutReceipt | null>(null);
  const [paymentReviewRequired, setPaymentReviewRequired] = useState(false);
  const [verificationAttempt, setVerificationAttempt] = useState(0);
  const [verificationPending, setVerificationPending] = useState(false);
  const [pendingCheckoutAttempt, setPendingCheckoutAttempt] = useState<PendingCheckoutAttempt | null>(getPendingCheckoutAttempt);
  const [abandonPayment, setAbandonPayment] = useState(() => (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward");
  const verificationRequestKeys = useRef(new Set<string>());
  const nightsFor = (room: CartRoom) => Math.max(1, (Date.parse(`${room.checkOut}T00:00:00Z`) - Date.parse(`${room.checkIn}T00:00:00Z`)) / 86_400_000 || 1);
  const totalNights = cart.reduce((sum, room) => sum + nightsFor(room), 0);
  const total = cart.reduce((sum, room) => sum + Number(room.priceNaira) * nightsFor(room), 0);
  const totalAdults = cart.reduce((sum, room) => sum + room.adults, 0);
  const totalChildren = cart.reduce((sum, room) => sum + room.children, 0);
  const invalidRoomDetails = cart.some((room) => !room.checkIn || !room.checkOut || room.checkOut <= room.checkIn || room.adults < 1 || room.children < 0 || room.adults + room.children > room.maxGuests || !room.guest.name.trim() || !/^\S+@\S+\.\S+$/.test(room.guest.email) || !room.guest.phone.trim());
  const returnQuery = new URLSearchParams(window.location.search);
  const hasPaymentReturn = Boolean((returnQuery.get("gateway") && (returnQuery.get("reference") || returnQuery.get("tx_ref") || returnQuery.get("paymentReference"))) || pendingCheckoutAttempt);

  useEffect(() => {
    const restoreCheckoutOnBack = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setBusy(false);
      setAbandonPayment(true);
      setVerificationAttempt((attempt) => attempt + 1);
    };
    window.addEventListener("pageshow", restoreCheckoutOnBack);
    return () => window.removeEventListener("pageshow", restoreCheckoutOnBack);
  }, []);

  useEffect(() => {
    fetch(`${siteConfig.apiBaseUrl}/payment-methods`).then(async (response) => {
      const result = await response.json() as { methods?: Array<{ code: string; name: string; available: boolean }> };
      if (!response.ok) return;
      setMethods(result.methods ?? []);
      const firstAvailable = (result.methods ?? []).find((method) => method.available);
      if (firstAvailable) setSelectedMethod(firstAvailable.code);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const gateway = params.get("gateway") ?? pendingCheckoutAttempt?.providerCode ?? null;
    const paymentReference = params.get("reference") ?? params.get("tx_ref") ?? params.get("paymentReference") ?? pendingCheckoutAttempt?.paymentReference ?? null;
    const providerReference = params.get("transaction_id") ?? params.get("transactionReference") ?? params.get("transRef") ?? "";
    if (!gateway || !paymentReference || confirmedReference) return;
    const requestKey = `${gateway}:${paymentReference}:${verificationAttempt}:${abandonPayment ? "abandon" : "verify"}`;
    if (verificationRequestKeys.current.has(requestKey)) return;
    verificationRequestKeys.current.add(requestKey);
    setBusy(true);
    setVerificationPending(false);
    setMessage(abandonPayment ? "Cancelling this checkout and releasing its room hold…" : "Verifying your payment securely…");
    fetch(`${siteConfig.apiBaseUrl}/checkout/verify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ providerCode: gateway, paymentReference, providerReference, abandon: abandonPayment }), signal: AbortSignal.timeout(20_000) })
      .then(async (response) => {
        const result = await response.json() as { status?: string; bookingReference?: string; receipt?: CheckoutReceipt | null; message?: string; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Payment status could not be verified.");
        if (result.status === "confirmed") {
          setVerificationPending(false);
          setPaymentReviewRequired(false);
          window.history.replaceState(null, "", window.location.pathname);
          setConfirmedReference(result.bookingReference ?? "");
          setConfirmedReceipt(result.receipt ?? null);
          setMessage(result.message ?? "Payment received. Your reservation is confirmed.");
          localStorage.removeItem(stayCartStorageKey);
          sessionStorage.removeItem(pendingCheckoutStorageKey);
          setPendingCheckoutAttempt(null);
          setCart([]);
        } else if (result.status === "review_required") {
          setVerificationPending(false);
          setPaymentReviewRequired(true);
          window.history.replaceState(null, "", window.location.pathname);
          setMessage(result.message ?? "Payment was received after the room hold ended. The room is not reserved; contact the hotel.");
          sessionStorage.removeItem(pendingCheckoutStorageKey);
          setPendingCheckoutAttempt(null);
        } else if (result.status === "failed") {
          setVerificationPending(false);
          setPaymentReviewRequired(false);
          setAbandonPayment(false);
          window.history.replaceState(null, "", window.location.pathname);
          setMessage(result.message ?? "Payment was not completed. The room hold has been released; you can try booking again.");
          sessionStorage.removeItem(pendingCheckoutStorageKey);
          setPendingCheckoutAttempt(null);
        } else {
          setVerificationPending(result.status === "pending");
          setPaymentReviewRequired(false);
          setMessage(result.message ?? (result.status === "failed" ? "Payment was not completed. Your room is not reserved." : "Payment is not confirmed yet. Your room is held temporarily, not reserved."));
          if (result.status === "failed") {
            sessionStorage.removeItem(pendingCheckoutStorageKey);
            setPendingCheckoutAttempt(null);
          }
        }
      })
      .catch((error) => {
        setVerificationPending(true);
        setMessage(error instanceof DOMException && ["AbortError", "TimeoutError"].includes(error.name) ? "Payment verification took too long. No reservation is confirmed; check the payment status again." : error instanceof Error ? error.message : "Payment status could not be verified.");
      })
      .finally(() => setBusy(false));
  }, [confirmedReference, verificationAttempt, pendingCheckoutAttempt, abandonPayment]);

  async function beginCheckout() {
    if (!cart.length || !selectedMethod || invalidRoomDetails) return;
    const primaryGuest = cart[0].guest;
    // The server supersedes any prior pending hold for this guest when it creates the new one.
    // Clear the browser's old callback reference so a previous gateway attempt cannot be resumed.
    sessionStorage.removeItem(pendingCheckoutStorageKey);
    setPendingCheckoutAttempt(null);
    window.history.replaceState(null, "", window.location.pathname);
    setBusy(true);
    setMessage("Securing your selected rooms and preparing checkout…");
    try {
      const response = await fetch(`${siteConfig.apiBaseUrl}/checkout`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guestName: primaryGuest.name, email: primaryGuest.email, phone: primaryGuest.phone, roomGuests: cart.map((room) => ({ roomTypeId: room.id, ...room.guest, checkIn: room.checkIn, checkOut: room.checkOut, adults: room.adults, children: room.children })), adults: totalAdults, children: totalChildren, roomTypeIds: cart.map((room) => room.id), providerCode: selectedMethod, idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json() as { checkoutUrl?: string; bookingReference?: string; paymentReference?: string; error?: string };
      if (!response.ok || !result.checkoutUrl) throw new Error(result.error ?? "Secure payment checkout could not be started.");
      if (result.paymentReference) {
        const attempt = { providerCode: selectedMethod, paymentReference: result.paymentReference };
        sessionStorage.setItem(pendingCheckoutStorageKey, JSON.stringify(attempt));
        setPendingCheckoutAttempt(attempt);
      }
      window.location.assign(result.checkoutUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Secure payment checkout could not be started. Your cart is unchanged.");
      setBusy(false);
    }
  }

  function removeRoom(roomId: string) {
    const nextCart = cart.filter((room) => room.id !== roomId);
    setCart(nextCart);
    localStorage.setItem(stayCartStorageKey, JSON.stringify(nextCart));
  }

  function updateRoomGuest(roomId: string, field: keyof StayGuest, value: string) {
    const nextCart = cart.map((room) => room.id === roomId ? { ...room, guest: { ...room.guest, [field]: value } } : room);
    setCart(nextCart);
    localStorage.setItem(stayCartStorageKey, JSON.stringify(nextCart));
  }

  function updateRoomDates(roomId: string, field: "checkIn" | "checkOut", value: string) {
    const nextCart = cart.map((room) => {
      if (room.id !== roomId) return room;
      const next = { ...room, [field]: value };
      if (field === "checkIn" && next.checkOut <= value) next.checkOut = toDateValue(shiftDate(new Date(`${value}T00:00:00`), 1));
      return next;
    });
    setCart(nextCart);
    localStorage.setItem(stayCartStorageKey, JSON.stringify(nextCart));
  }

  function updateRoomParty(roomId: string, field: "adults" | "children", value: number) {
    const nextCart = cart.map((room) => room.id === roomId ? { ...room, [field]: value } : room);
    setCart(nextCart);
    localStorage.setItem(stayCartStorageKey, JSON.stringify(nextCart));
  }

  return <section className="checkout-page">
    {confirmedReference && <div className="checkout-confirmed-banner"><span>✓</span><div><b>Reservation confirmed</b><small>Reference {confirmedReference}</small></div>{confirmedReceipt&&<button type="button" onClick={()=>printBill({hotelName:siteConfig.hotel.name,hotelAddress:siteConfig.hotel.address,hotelPhone:siteConfig.hotel.primaryPhoneDisplay,hotelEmail:siteConfig.hotel.email,title:"Room booking receipt",reference:confirmedReceipt.bookingReference,issuedAt:confirmedReceipt.payment.receivedAt??confirmedReceipt.createdAt,guestName:confirmedReceipt.guestName,guestEmail:confirmedReceipt.email,guestPhone:confirmedReceipt.phone,status:"Paid · reservation confirmed",paymentMethod:confirmedReceipt.payment.providerCode, currencyCode:confirmedReceipt.currencyCode,lines:confirmedReceipt.rooms.flatMap(room=>room.priceLines.length?room.priceLines.map((line,index)=>({description:`${room.roomTypeName} · ${line.description}${index===0?` · ${room.checkIn} to ${room.checkOut}${room.roomNumber?` · Room ${room.roomNumber}`:""} · ${room.adultCount} adults, ${room.childCount} children · Traveling guest: ${room.guestName}`:""}`,quantity:line.quantity,unitAmount:line.unitAmount,amount:line.lineTotal})): [{description:`${room.roomTypeName} · ${room.checkIn} to ${room.checkOut}${room.roomNumber?` · Room ${room.roomNumber}`:""} · Traveling guest: ${room.guestName}`,quantity:"1",unitAmount:room.grandTotal,amount:room.grandTotal}]),totals:[{label:"Room subtotal",amount:confirmedReceipt.roomSubtotal},{label:"Discount",amount:confirmedReceipt.discountTotal,negative:true},{label:"Tax",amount:confirmedReceipt.taxTotal},{label:"Additional charges",amount:confirmedReceipt.additionalChargesTotal},{label:"Total paid",amount:confirmedReceipt.payment.amount,emphasize:true}],note:`Payment reference ${confirmedReceipt.payment.paymentReference}. This receipt is issued after successful payment verification.`})}>PRINT RECEIPT</button>}<a href="/">RETURN TO HOTEL</a></div>}
    <div className="checkout-page-top"><a href="/rooms/" className="checkout-back-link">← CONTINUE BROWSING ROOMS</a><span>01 <i /> 02 <i /> 03</span></div>
    <header className="checkout-page-heading"><p className="section-kicker">YOUR STAY · SECURE CHECKOUT</p><h1>Complete your<br /><em>Regal stay.</em></h1><p>Every room keeps its own travelers, guest contact, and visiting dates together. You can return to the room list to add another room type; a room type can only appear once in your cart.</p></header>
    <div className="checkout-page-layout">
      <div className="checkout-page-main">
        <section className="checkout-cart-section" data-tour="checkout-cart"><div className="checkout-section-heading"><div><p className="section-kicker">YOUR SELECTION</p><h2>Rooms in your stay <span>{cart.length}</span></h2></div><a href="/rooms/" data-tour="checkout-add-room">＋ ADD ANOTHER ROOM</a></div>
          {cart.length ? <div className="checkout-cart-list">{cart.map((room, index) => { const roomNights = nightsFor(room); const roomSubtotal = Number(room.priceNaira) * roomNights; return <div className="checkout-room-package" key={room.id}><article className="checkout-cart-room"><img src={room.imageUrl} alt={room.name} /><div><span>ROOM {String(index + 1).padStart(2, "0")}</span><h3>{room.name}</h3><p>{room.sizeSqft ? `${room.sizeSqft.toLocaleString("en-NG")} ft² · ` : ""}{roomNights} night{roomNights === 1 ? "" : "s"}</p><p>{room.checkIn} → {room.checkOut} · {room.adults} adult{room.adults === 1 ? "" : "s"} · {room.children} child{room.children === 1 ? "" : "ren"}</p><div className="checkout-cart-room-price"><span>₦{Number(room.priceNaira).toLocaleString("en-NG")} × {roomNights} night{roomNights === 1 ? "" : "s"}</span><b>ROOM SUBTOTAL · ₦{roomSubtotal.toLocaleString("en-NG")}</b></div></div><button type="button" onClick={() => removeRoom(room.id)} aria-label={`Remove ${room.name} from your cart`}>REMOVE</button></article><div className="checkout-room-guest"><div className="checkout-room-guest-title"><span>THIS ROOM’S GUEST &amp; VISITING DETAILS</span><b>{room.name}</b></div><div className="checkout-stay-grid checkout-room-dates"><label>CHECK IN<input type="date" required min={toDateValue(new Date())} value={room.checkIn} onChange={(event) => updateRoomDates(room.id, "checkIn", event.target.value)} /></label><label>CHECK OUT<input type="date" required min={toDateValue(shiftDate(new Date(`${room.checkIn}T00:00:00`), 1))} value={room.checkOut} onChange={(event) => updateRoomDates(room.id, "checkOut", event.target.value)} /></label></div><div className="checkout-stay-grid checkout-room-dates"><label>ADULTS<input type="number" required min="1" max={room.maxGuests} value={room.adults} onChange={(event) => updateRoomParty(room.id, "adults", Number(event.target.value))} /></label><label>CHILDREN<input type="number" required min="0" max={room.maxGuests} value={room.children} onChange={(event) => updateRoomParty(room.id, "children", Number(event.target.value))} /></label></div><div className="checkout-guest-grid"><label>FULL NAME<input autoComplete="name" required value={room.guest.name} onChange={(event) => updateRoomGuest(room.id, "name", event.target.value)} /></label><label>EMAIL ADDRESS<input type="email" autoComplete="email" required value={room.guest.email} onChange={(event) => updateRoomGuest(room.id, "email", event.target.value)} /></label><label>PHONE NUMBER<input type="tel" autoComplete="tel" required value={room.guest.phone} onChange={(event) => updateRoomGuest(room.id, "phone", event.target.value)} /></label></div></div></div>; })}</div> : <div className="checkout-cart-empty" data-tour="checkout-add-room"><span>⌂</span><h3>Your stay is empty</h3><p>Choose an available room to begin. Add another room from a different room type before checking out.</p><a href="/rooms/">EXPLORE ROOMS <span>↗</span></a></div>}
        </section>
      </div>
      <aside className="checkout-page-summary"><p className="section-kicker">PAYMENT METHOD</p><h2>Choose how to pay.</h2><p className="checkout-payment-intro">Select a secure payment provider. Only gateways enabled by the hotel are available.</p><div className="checkout-payment-methods" data-tour="checkout-payment-methods">{methods.map((method) => <label key={method.code} style={{ "--provider-color": paymentProviderBrand[method.code as keyof typeof paymentProviderBrand]?.color ?? "#ab8e58", "--provider-tint": paymentProviderBrand[method.code as keyof typeof paymentProviderBrand]?.tint ?? "#fff" } as React.CSSProperties} className={`provider-${method.code} ${method.available ? "is-enabled" : "is-disabled"}${selectedMethod === method.code ? " is-selected" : ""}`}><input type="radio" name="paymentMethod" value={method.code} disabled={!method.available || busy || Boolean(confirmedReference)} checked={selectedMethod === method.code} onChange={() => setSelectedMethod(method.code)} /><span className="payment-provider-mark"><img src={paymentProviderBrand[method.code as keyof typeof paymentProviderBrand]?.logo} alt={`${method.name} logo`} /></span><span><b>{method.name}</b><small>{method.available ? "Secure online payment" : "Not enabled yet"}</small></span><i>{method.available ? "○" : "—"}</i></label>)}</div>{methods.length > 0 && !methods.some((method) => method.available) && <p className="checkout-gateway-notice">Online payment is not configured yet. Payment providers will appear here when enabled by the hotel administrator.</p>}<div className="checkout-summary-divider" /><div className="checkout-summary-line"><span>{cart.length} room{cart.length === 1 ? "" : "s"} · {totalNights} room-night{totalNights === 1 ? "" : "s"}</span><b>₦{total.toLocaleString("en-NG")}</b></div><div className="checkout-summary-total" data-tour="checkout-total"><span>Estimated total</span><b>₦{total.toLocaleString("en-NG")}</b></div><p className="checkout-summary-foot">Rooms are held briefly while you pay. Your reservation is confirmed when the selected provider verifies payment.</p><button className="checkout-pay-button" data-tour="checkout-pay" type="button" disabled={!cart.length || cart.some((room) => !room.checkIn || !room.checkOut || room.checkOut <= room.checkIn || !room.guest.name.trim() || !/^\S+@\S+\.\S+$/.test(room.guest.email) || !room.guest.phone.trim()) || !selectedMethod || !methods.find((method) => method.code === selectedMethod)?.available || busy || Boolean(confirmedReference) || paymentReviewRequired || verificationPending} onClick={() => void beginCheckout()}>{busy ? "PREPARING SECURE CHECKOUT…" : selectedMethod ? `CONTINUE WITH ${methods.find((method) => method.code === selectedMethod)?.name?.toUpperCase()}` : "SELECT A PAYMENT METHOD"}<span>↗</span></button>{message && <p className="checkout-gateway-notice" role="status">{message}</p>}{hasPaymentReturn && verificationPending && !busy && !confirmedReference && <button type="button" className="checkout-verify-button" onClick={() => setVerificationAttempt((attempt) => attempt + 1)}>CHECK PAYMENT STATUS</button>}</aside>
    </div>
  </section>;
}

function AboutLandingPage() {
  const team = [
    ["General Manager", "Didi Caution", `${imageBase}/2026/07/DIDI-CAUTION-550x687.webp`],
    ["HRM / FOM", "Ogedengbe Ebenezer Sunday", `${imageBase}/2026/05/33-550x687.webp`],
    ["Accountant", "Vera Ochiedu-Victor", `${imageBase}/2026/05/11-550x687.webp`],
    ["Brand & Marketing Manager", "Ivan Agafie", `${imageBase}/2026/07/IMG_1545-550x655.webp`],
    ["Food and Beverage Manager", "Iseki Tiana", `${imageBase}/2026/07/IMG_1549-550x687.webp`],
    ["Manager, NewYorker by Regal", "Sule Taofik", `${imageBase}/2026/07/IMG_4288-550x688.webp`],
  ];
  return <div className="about-page">
    <section className="company-hero" data-tour="page-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.76),rgba(5,5,5,.2)),linear-gradient(0deg,rgba(5,5,5,.42),transparent 58%),url(${imageBase}/2026/05/OFI0804-370x247.webp)` }}><div className="company-hero-copy"><p className="section-kicker">WELCOME TO REGALEMPIRE</p><h1>A Sanctuary of<br /><em>Bespoke Luxury.</em></h1><p>Where royalty meets refined comfort, in the heart of Auchi, Edo State.</p><a className="company-hero-link" href="#about-story">DISCOVER OUR STORY <span>↓</span></a></div><span className="company-hero-caption">HOSPITALITY WITH AN AUTHENTIC NIGERIAN SOUL</span></section>
    <section className="about-welcome"><div className="about-photo-stack"><img className="about-photo-main" src={`${imageBase}/2026/05/Untitled-design-5-600x902.webp`} alt="Regal Empire Luxury Hotel" /><img className="about-photo-small" src={`${imageBase}/2026/05/OFI0804-370x247.webp`} alt="A welcoming view inside Regal Empire" /><span>AUCHI · EDO STATE · NIGERIA</span></div><div className="about-welcome-copy"><p className="section-kicker">WELCOME TO REGAL EMPIRE</p><h2>A Sanctuary of Bespoke Luxury <em>in Auchi.</em></h2><p>Located along the KM 132 Auchi-Okene Expressway in Auchi, Edo State, Regal Empire Luxury Hotel is the region’s premier destination for world-class hospitality. From the moment you arrive, every detail—from our elegantly appointed suites to our curated dining experiences—is crafted to make your stay truly exceptional.</p><div className="about-quick-facts"><div><b>5</b><span>ROOM CATEGORIES</span></div><div><b>24/7</b><span>SECURITY &amp; FRONT DESK</span></div><div><b>AUCHI</b><span>EDO STATE, NIGERIA</span></div></div><div className="about-page-links"><a href="/rooms/">VIEW OUR ROOMS <span>↗</span></a><a href="/facilities/">EXPLORE OUR FACILITIES <span>↗</span></a></div></div></section>
    <section className="about-story" id="about-story"><div className="about-story-copy"><p className="section-kicker">THE STORY OF OUR HOTEL</p><h2>Born from a vision<br /><em>of excellence.</em></h2><p>Regal Empire Luxury Hotel was founded on a singular belief: that Auchi, the proud commercial heart of Etsako West in Edo State, deserved a world-class luxury hospitality destination it could call its own.</p><p>A place where business leaders, government officials, and discerning travelers could find comfort, privacy, and exceptional service without leaving Nigeria’s midlands. Today, that vision shapes every welcome, every thoughtfully prepared meal, and every moment of rest.</p><a href="/our-restaurant/">EXPERIENCE OUR HOSPITALITY <span>↗</span></a></div><div className="about-story-image"><img src={`${imageBase}/2026/05/2-1-370x556.webp`} alt="The considered interiors of Regal Empire" loading="lazy" /><span>ROOTED IN AUCHI.<br />MADE FOR THE WORLD.</span></div></section>
    <section className="about-values"><p className="section-kicker">WHAT MAKES A STAY WITH US</p><h2>Every detail begins<br /><em>with how you feel.</em></h2><div className="about-value-grid"><article><span>01</span><h3>Genuine warmth</h3><p>Indigenous hospitality and attentive service make every guest feel welcome.</p></article><article><span>02</span><h3>Thoughtful comfort</h3><p>Refined rooms, considered amenities, and spaces designed for a restful stay.</p></article><article><span>03</span><h3>A sense of place</h3><p>World-class experiences grounded in the culture and character of Edo State.</p></article></div></section>
    <section className="about-team"><div className="about-team-heading"><p className="section-kicker">THE PEOPLE BEHIND THE WELCOME</p><h2>Meet our team.</h2><p>Warm hospitality begins with people who care about the details.</p></div><div className="about-team-grid">{team.map(([role, name, image]) => <article key={name}><img src={image} alt={name} loading="lazy" /><div><p>{role}</p><h3>{name}</h3></div></article>)}</div></section>
    <section className="about-cta" id="about-booking" data-tour="about-booking"><p className="section-kicker">WE LOOK FORWARD TO WELCOMING YOU</p><h2>Your stay begins<br /><em>with a warm welcome.</em></h2><a href="/rooms/">FIND YOUR ROOM <span>↗</span></a></section>
  </div>;
}

function ContactLandingPage() {
  const [contactMessage, setContactMessage] = useState("");
  const submitContact = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "");
    const email = String(form.get("email") ?? "");
    const subject = String(form.get("subject") ?? "Hotel enquiry");
    const message = String(form.get("message") ?? "");
    const body = `Name: ${name}\nEmail: ${email}\n\n${message}`;
    setContactMessage("Your email app will open with your enquiry ready to send.");
    window.location.href = `mailto:${siteConfig.hotel.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };
  return <div className="contact-page">
    <section className="company-hero contact-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.76),rgba(5,5,5,.22)),linear-gradient(0deg,rgba(5,5,5,.42),transparent 58%),url(${imageBase}/2026/07/Lobby-e1783618203973-780x644.webp)` }}><div className="company-hero-copy"><p className="section-kicker">WE’RE HERE TO HELP</p><h1>Let’s start<br /><em>a conversation.</em></h1><p>For bookings and enquiries, please call us or write to us. Our team is ready to help.</p><a className="company-hero-link" href="#contact-form">GET IN TOUCH <span>↓</span></a></div><span className="company-hero-caption">REGALEMPIRE · AUCHI, EDO STATE</span></section>
    <section className="contact-main" id="contact-form"><div className="contact-information" data-tour="contact-details"><p className="section-kicker">CONTACT REGAL EMPIRE</p><h2>We’d be delighted<br /><em>to hear from you.</em></h2><p className="contact-intro">Reach our reservations team directly or send a message using the form. We’ll be glad to help with your stay, dining, and hotel enquiries.</p><div className="contact-detail"><span>01 · DIRECT RESERVATIONS</span><a href={`mailto:${siteConfig.hotel.email}`}>{siteConfig.hotel.email}</a><a href={`tel:${siteConfig.hotel.primaryPhone}`}>{siteConfig.hotel.primaryPhoneDisplay}</a></div><div className="contact-detail"><span>02 · HOTEL ADDRESS</span><p>{siteConfig.hotel.address}</p><a className="contact-directions" href={siteConfig.links.maps} target="_blank" rel="noreferrer">GET DIRECTIONS <b>↗</b></a></div><div className="contact-social-links"><span>STAY CONNECTED</span><a href={siteConfig.links.instagram} target="_blank" rel="noreferrer">Instagram ↗</a><a href={siteConfig.links.facebook} target="_blank" rel="noreferrer">Facebook ↗</a></div></div>
      <div className="contact-form-wrap"><p className="section-kicker">HAVE ANY QUESTIONS?</p><h3>Send us a message.</h3><form className="contact-form" onSubmit={submitContact}><label>Your name<input name="name" autoComplete="name" required /></label><label>Your email<input name="email" type="email" autoComplete="email" required /></label><label>Subject<input name="subject" required /></label><label>Your message<textarea name="message" rows={5} required /></label><button type="submit" data-tour="contact-form">SEND YOUR ENQUIRY <span>↗</span></button>{contactMessage && <p role="status" className="contact-form-status">{contactMessage}</p>}</form></div>
    </section>
    <section className="contact-map"><div><p className="section-kicker">FIND US IN AUCHI</p><h2>Come and see us.</h2><p>{siteConfig.hotel.address}.</p><a href={siteConfig.links.maps} target="_blank" rel="noreferrer">OPEN DIRECTIONS <span>↗</span></a></div><iframe title="Map showing Regal Empire Luxury Hotel in Auchi" loading="lazy" src={siteConfig.links.mapEmbed} referrerPolicy="no-referrer-when-downgrade" /></section>
  </div>;
}

function GalleryLandingPage({ media = [] }: { media?: PublicHotelMedia[] }) {
  const galleryItems = [
    { title: "A grand welcome", category: "The Hotel", image: `${imageBase}/2026/07/Lobby-e1783618203973-780x644.webp` },
    { title: "A sanctuary of comfort", category: "Rooms & Suites", image: `${imageBase}/2023/05/IMG_1535-scaled.webp` },
    { title: "The Fine Dining", category: "Dining", image: `${imageBase}/2026/05/OFI0591-scaled.webp` },
    { title: "Moments by the water", category: "Pool & Wellness", image: `${imageBase}/2026/05/OFI9249-780x520.webp` },
    { title: "Thoughtful details", category: "Rooms & Suites", image: `${imageBase}/2026/05/OFI0804-370x247.webp` },
    { title: "NewYorker by Regal", category: "Dining", image: `${imageBase}/2026/05/OFI0577-scaled.webp` },
    { title: "The Diplomatic Suite", category: "Rooms & Suites", image: `${imageBase}/2023/05/IMG_1535-scaled.webp` },
    { title: "A place to unwind", category: "Pool & Wellness", image: `${imageBase}/2023/04/lindsay-cash-Md_DhaFsnCQ-unsplash-780x520.jpg` },
    { title: "Elegant spaces", category: "The Hotel", image: `${imageBase}/2026/07/Screenshot-2026-07-09-at-5.35.06-PM-scaled-e1783615085706-780x440.png` },
    { title: "Designed for every stay", category: "Rooms & Suites", image: `${imageBase}/2023/05/IMG_3262-1-scaled.webp` },
    { title: "A taste of Regal", category: "Dining", image: `${imageBase}/2026/05/OFI0584-scaled.webp` },
    { title: "Ososo Hills", category: "Around Edo", image: `${imageBase}/2026/07/2-2.webp` },
    { title: "Meetings & celebrations", category: "The Hotel", image: `${imageBase}/2026/07/meeting-room-e1783614572566-780x647.webp` },
    { title: "Okomu National Park", category: "Around Edo", image: `${imageBase}/2026/07/1-3-600x900.webp` },
    { title: "A relaxing retreat", category: "Pool & Wellness", image: `${imageBase}/2023/05/IMG_1509-1200x900.webp` },
    { title: "Benin National Museum", category: "Around Edo", image: `${imageBase}/2026/07/3-1-600x900.webp` },
    ...media.filter((item) => item.mediaType === "gallery").map((item) => ({ title: item.altText || "Regal Empire", category: "The Hotel", image: item.url })),
  ];
  const categories = ["All", "The Hotel", "Rooms & Suites", "Dining", "Pool & Wellness", "Around Edo"];
  const [activeCategory, setActiveCategory] = useState("All");
  const [activeImage, setActiveImage] = useState<(typeof galleryItems)[number] | null>(null);
  useEffect(() => {
    if (!activeImage) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setActiveImage(null); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [activeImage]);
  const visibleImages = activeCategory === "All" ? galleryItems : galleryItems.filter((item) => item.category === activeCategory);
  return <div className="gallery-page">
    <section className="company-hero gallery-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.76),rgba(5,5,5,.18)),linear-gradient(0deg,rgba(5,5,5,.42),transparent 58%),url(${media.find((item) => item.mediaType === "hero" && !/\.(?:mp4|webm)(?:\?|$)/i.test(item.url))?.url ?? `${imageBase}/2026/05/OFI0804-370x247.webp`})` }}><div className="company-hero-copy"><p className="section-kicker">A CLOSER LOOK AT REGALEMPIRE</p><h1>Moments worth<br /><em>remembering.</em></h1><p>Explore the spaces, details, and experiences that make a stay with us special.</p><a className="company-hero-link" href="#gallery-grid">EXPLORE THE GALLERY <span>↓</span></a></div><span className="company-hero-caption">THE REGALEMPIRE EXPERIENCE</span></section>
    <section className="gallery-content" id="gallery-grid" data-tour="gallery-grid"><div className="gallery-heading"><p className="section-kicker">THE HOTEL · THE ROOMS · THE MOMENTS</p><h2>A glimpse of <em>Regal Empire.</em></h2></div><div className="gallery-filters" aria-label="Filter gallery images">{categories.map((category) => <button type="button" key={category} className={activeCategory === category ? "is-active" : ""} aria-pressed={activeCategory === category} onClick={() => setActiveCategory(category)}>{category}</button>)}</div><div className="gallery-masonry">{visibleImages.map((item, index) => <button type="button" className="gallery-tile" key={`${item.title}-${index}`} onClick={() => setActiveImage(item)} aria-label={`View photo: ${item.title}`}><img src={item.image} alt={item.title} loading="lazy" /><span><small>{item.category}</small><b>{item.title}</b><i>↗</i></span></button>)}</div></section>
    {activeImage && <div className="gallery-lightbox" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setActiveImage(null); }}><section role="dialog" aria-modal="true" aria-label={activeImage.title}><button type="button" onClick={() => setActiveImage(null)} aria-label="Close image">×</button><img src={activeImage.image} alt={activeImage.title} /><div><span>{activeImage.category}</span><h2>{activeImage.title}</h2></div></section></div>}
  </div>;
}

function NewYorkerLandingPage() {
  return <div className="experience-page newyorker-page">
    <section className="experience-hero newyorker-hero" data-tour="page-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.72),rgba(5,5,5,.18)),linear-gradient(0deg,rgba(5,5,5,.44),transparent 58%),url(${imageBase}/2026/05/OFI9249-780x520.webp)` }}>
      <div className="experience-hero-copy"><p className="section-kicker">POOLSIDES AT REGALEMPIRE</p><h1>NewYorker<br /><em>by Regal</em></h1><p>Handcrafted cocktails. Poolside moments. A relaxed change of pace.</p><a href="#newyorker-experience" className="experience-hero-link">DISCOVER THE POOLSIDE BAR <span>↓</span></a></div><span className="experience-hero-caption">A LITTLE ESCAPE, BESIDE THE WATER</span>
    </section>
    <section className="experience-intro" id="newyorker-experience"><div className="experience-photo-grid"><img className="experience-photo-main" src={`${imageBase}/2026/05/OFI9249-780x520.webp`} alt="Swimming pool at Regal Empire Luxury Hotel" /><img className="experience-photo-detail" src={`${imageBase}/2026/05/OFI0577-scaled.webp`} alt="Poolside dining at NewYorker by Regal" /><span>POOL · BAR · GOOD COMPANY</span></div><div className="experience-intro-copy"><p className="section-kicker">A CHANGE OF SCENE</p><h2>Stay for the moment.<br /><em>Savour the evening.</em></h2><p>NewYorker by Regal is our poolside bar: a relaxed setting for handcrafted cocktails, easy conversation, and time beside the water. Settle in after a swim or make it your evening’s first stop. Warm service and a little vacation feeling come standard.</p><div className="experience-detail-list"><div><span>01</span><p><b>Poolside setting</b><small>Unwind beside the hotel swimming pool.</small></p></div><div><span>02</span><p><b>Handcrafted cocktails</b><small>Ask our team about the current bar selection.</small></p></div><div><span>03</span><p><b>Made for lingering</b><small>Take a pause, enjoy good company, and stay awhile.</small></p></div></div><a className="experience-outline-link" href={`tel:${siteConfig.hotel.primaryPhone}`}>CALL TO ENQUIRE <span>↗</span></a></div></section>
    <section className="newyorker-moment"><div className="newyorker-moment-image"><img src={`${imageBase}/2026/05/OFI0577-scaled.webp`} alt="A relaxed dining and drinks moment at Regal Empire" loading="lazy" /></div><div className="newyorker-moment-copy"><p className="section-kicker">YOUR POOLSIDE RITUAL</p><h2>Easy afternoons.<br /><em>Golden evenings.</em></h2><p>Pair a refreshing dip with something from the bar, then settle in as the day winds down. NewYorker by Regal brings the hotel’s warm hospitality to a slower, more casual setting.</p><a href={`mailto:${siteConfig.hotel.email}?subject=NewYorker%20by%20Regal%20enquiry`}>ASK ABOUT THE POOLSIDE BAR <span>↗</span></a></div></section>
    <section className="experience-reservation" id="poolside-reservations" data-tour="newyorker-reservations"><p className="section-kicker">COME BY AND MAKE YOURSELF AT HOME</p><h2>Meet us by the pool.</h2><p>For opening hours, the current drinks selection, or group enquiries, contact our team.</p><div><a href={`tel:${siteConfig.hotel.primaryPhone}`}>CALL {siteConfig.hotel.primaryPhoneDisplay}</a><a href={`mailto:${siteConfig.hotel.email}?subject=NewYorker%20by%20Regal%20enquiry`}>SEND AN ENQUIRY <span>↗</span></a></div></section>
  </div>;
}

function LavishRelaxationLandingPage() {
  return <div className="experience-page lavish-page">
    <section className="experience-hero lavish-hero" data-tour="page-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.74),rgba(5,5,5,.22)),linear-gradient(0deg,rgba(5,5,5,.42),transparent 58%),url(${imageBase}/2023/04/lindsay-cash-Md_DhaFsnCQ-unsplash-780x520.jpg)` }}>
      <div className="experience-hero-copy"><p className="section-kicker">WELLNESS · STILLNESS · REGALEMPIRE</p><h1>Lavish<br /><em>Relaxation</em></h1><p>Make space to slow down, restore, and feel your best.</p><a href="#relaxation-experience" className="experience-hero-link">FIND YOUR MOMENT OF CALM <span>↓</span></a></div><span className="experience-hero-caption">THE IMPERIAL SPA & WELLNESS RETREAT</span>
    </section>
    <section className="experience-intro" id="relaxation-experience"><div className="experience-photo-grid"><img className="experience-photo-main" src={`${imageBase}/2023/04/lindsay-cash-Md_DhaFsnCQ-unsplash-780x520.jpg`} alt="A calm wellness space at Regal Empire" /><img className="experience-photo-detail" src={`${imageBase}/2026/05/OFI9249-780x520.webp`} alt="The tranquil swimming pool at Regal Empire" /><span>RESTORE · RECHARGE · REPEAT</span></div><div className="experience-intro-copy"><p className="section-kicker">THE IMPERIAL SPA &amp; WELLNESS RETREAT</p><h2>Let the day fall away.<br /><em>Return to yourself.</em></h2><p>Surrender to total rejuvenation in our wellness retreat. Our expert therapists tailor each session to your needs, with experiences designed to help you release tension, restore balance, and leave feeling renewed.</p><div className="relaxation-treatment-list"><div><span>01</span><h3>Signature massages</h3></div><div><span>02</span><h3>Holistic therapies</h3></div><div><span>03</span><h3>Steam &amp; hydrotherapy</h3></div><div><span>04</span><h3>Beauty treatments</h3></div></div><a className="experience-outline-link" href={`tel:${siteConfig.hotel.primaryPhone}`}>ENQUIRE ABOUT A TREATMENT <span>↗</span></a></div></section>
    <section className="relaxation-pool"><div className="relaxation-pool-image"><img src={`${imageBase}/2026/05/OFI9249-780x520.webp`} alt="The swimming pool at Regal Empire Luxury Hotel" loading="lazy" /></div><div className="relaxation-pool-copy"><p className="section-kicker">A TRANQUIL ESCAPE</p><h2>Float into<br /><em>the quiet.</em></h2><p>Unwind and recharge in our serene swimming pool and wellness space. Whether enjoying a refreshing swim, lounging poolside, or taking a calm wellness escape, every detail is made to help you reset.</p><a href="/newyorker-by-regal/">DISCOVER NEWYORKER BY REGAL <span>↗</span></a></div></section>
    <section className="experience-reservation" id="relaxation-booking" data-tour="relaxation-booking"><p className="section-kicker">YOUR TIME TO RESTORE</p><h2>Make room for relaxation.</h2><p>Contact our team to enquire about available spa treatments and wellness experiences.</p><div><a href={`tel:${siteConfig.hotel.primaryPhone}`}>CALL {siteConfig.hotel.primaryPhoneDisplay}</a><a href={`mailto:${siteConfig.hotel.email}?subject=Spa%20and%20wellness%20enquiry`}>SEND AN ENQUIRY <span>↗</span></a></div></section>
  </div>;
}

function RestaurantLandingPage() {
  const [menuFlipped, setMenuFlipped] = useState(false);
  return <div className="restaurant-page">
    <section className="restaurant-page-hero" data-tour="page-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.76),rgba(5,5,5,.22)),linear-gradient(0deg,rgba(5,5,5,.4),transparent 58%),url(${imageBase}/2026/05/OFI0591-scaled.webp)` }}>
      <div className="restaurant-page-hero-copy"><p className="section-kicker">THE FINE DINING · REGALEMPIRE</p><h1>Our<br /><em>Restaurant</em></h1><p>A culinary journey fit for royalty. Where Nigerian flavour meets world-class refinement, every dish a masterpiece, every evening an occasion.</p><a href="#fine-dining" className="restaurant-page-hero-link">COME TO THE TABLE <span>↓</span></a></div>
      <span className="restaurant-page-hero-caption">A TASTE OF REGALEMPIRE</span>
    </section>
    <section className="restaurant-experience" id="fine-dining">
      <div className="restaurant-photo-composition"><img className="restaurant-photo-main" src={`${imageBase}/2026/05/OFI0591-scaled.webp`} alt="The dining room at Regal Empire Luxury Hotel" /><img className="restaurant-photo-detail" src={`${imageBase}/2026/05/OFI0584-scaled.webp`} alt="A detail from the restaurant at Regal Empire" /><span>01 <i /> THE FINE DINING</span></div>
      <div className="restaurant-experience-copy"><p className="section-kicker">BON APPÉTIT DURING VACATIONS AND TRIPS</p><h2>Experience exquisite cuisine<br /><em>from all over the world.</em></h2><p>At The Fine Dining, the signature restaurant of Regal Empire Luxury Hotel, our master chefs craft extraordinary dishes that celebrate both the rich, vibrant flavours of Nigerian cuisine and the finest international culinary traditions. Every ingredient is sourced with intention. Every plate is an expression of artistry.</p>
        <dl className="restaurant-facts"><div><dt>LOCATION</dt><dd>The Fine Dining</dd></div><div><dt>WE SERVE</dt><dd>Breakfast, Brunch, Lunch, Dinner, Dessert</dd></div><div><dt>PHONE</dt><dd><a href={`tel:${siteConfig.hotel.primaryPhone}`}>{siteConfig.hotel.primaryPhoneDisplay}</a></dd></div><div><dt>HOURS</dt><dd>7:00 am – 10:00 pm</dd></div></dl>
        <button type="button" className="restaurant-menu-toggle" data-tour="restaurant-menu" aria-pressed={menuFlipped} onClick={() => setMenuFlipped((flipped) => !flipped)}>{menuFlipped ? "RETURN TO THE TABLE" : "FLIP OUR MENU"}<span>{menuFlipped ? "↶" : "↻"}</span></button>
        <div className={`restaurant-menu-reveal${menuFlipped ? " is-flipped" : ""}`} aria-live="polite"><div className="restaurant-menu-face restaurant-menu-front"><span>THE FINE DINING</span><strong>A menu for every moment.</strong><small>7:00 AM — 10:00 PM</small></div><div className="restaurant-menu-face restaurant-menu-back"><span>FROM MORNING TO EVENING</span><strong>Breakfast · Brunch · Lunch · Dinner · Dessert</strong><small>For reservations, call {siteConfig.hotel.primaryPhoneDisplay}</small></div></div>
      </div>
    </section>
    <section className="restaurant-buffets"><div className="restaurant-section-heading"><p className="section-kicker">SUNDAY AT THE FINE DINING</p><h2>Gather around.<br /><em>Stay a little longer.</em></h2><p>Make Sunday a delicious occasion with a generous spread of local and international favourites.</p></div><div className="restaurant-buffet-grid">
      <article className="restaurant-buffet-card"><div className="restaurant-buffet-image"><img src={`${imageBase}/2026/05/OFI0577-scaled.webp`} alt="A table set for brunch at Regal Empire" loading="lazy" /><span>12:00 PM — 5:00 PM</span></div><div className="restaurant-buffet-copy"><p className="section-kicker">EVERY SUNDAY</p><h3>Brunch Buffet</h3><p>A lavish weekend brunch spread featuring live carving stations, a dessert table, and free-flowing mocktails.</p><a href={`mailto:${siteConfig.hotel.email}?subject=Book%20a%20Sunday%20brunch%20table`}>BOOK A TABLE <span>↗</span></a></div></article>
      <article className="restaurant-buffet-card"><div className="restaurant-buffet-image"><img src={`${imageBase}/2026/05/OFI0584-scaled.webp`} alt="Dinner service at The Fine Dining" loading="lazy" /><span>5:00 PM — 10:00 PM</span></div><div className="restaurant-buffet-copy"><p className="section-kicker">EVERY SUNDAY</p><h3>Dinner Buffet</h3><p>Enjoy a delicious selection of freshly prepared local and international favourites in an elegant dining setting.</p><a href={`mailto:${siteConfig.hotel.email}?subject=Sunday%20dinner%20buffet%20enquiry`}>INQUIRE NOW <span>↗</span></a></div></article>
    </div></section>
    <section className="restaurant-newyorker" id="newyorker"><div className="restaurant-newyorker-image"><img src={`${imageBase}/2026/05/OFI0577-scaled.webp`} alt="NewYorker by Regal" loading="lazy" /></div><div className="restaurant-newyorker-copy"><p className="section-kicker">A CHANGE OF SCENE</p><h2>NewYorker<br /><em>by Regal</em></h2><p>Settle in for handcrafted cocktails and a relaxed poolside moment at NewYorker by Regal. A different mood, with the same warm hospitality.</p><a href={`tel:${siteConfig.hotel.primaryPhone}`}>ASK ABOUT THE POOLSIDE BAR <span>↗</span></a></div></section>
    <section className="restaurant-reservation-cta" id="restaurant-reservations" data-tour="restaurant-reservations"><p className="section-kicker">MAKE AN EVENING OF IT</p><h2>Your table is waiting.</h2><p>For a reservation or dining enquiry, our team would be delighted to help.</p><div><a href={`mailto:${siteConfig.hotel.email}?subject=Restaurant%20reservation`} className="restaurant-reservation-primary">RESERVE A TABLE <span>↗</span></a><a href={`tel:${siteConfig.hotel.primaryPhone}`} className="restaurant-reservation-secondary">CALL {siteConfig.hotel.primaryPhoneDisplay}</a></div></section>
  </div>;
}

function FacilitiesLandingPage() {
  return <div className="facilities-page">
    <section className="facilities-page-hero" data-tour="page-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.74),rgba(5,5,5,.2)),linear-gradient(0deg,rgba(5,5,5,.36),transparent 58%),url(${imageBase}/2026/07/Lobby-e1783618203973-780x644.webp)` }}>
      <div className="facilities-page-hero-copy"><p className="section-kicker">REGALEMPIRE · AUCHI</p><h1>Every Comfort.<br /><em>Every Indulgence.</em></h1><p>Discover the thoughtful details that make every stay exceptional.</p><a href="#facilities-collection" className="facilities-page-hero-link">EXPLORE OUR FACILITIES <span>↓</span></a></div>
      <span className="facilities-page-hero-caption">HOSPITALITY, THOUGHTFULLY DELIVERED</span>
    </section>
    <section className="facilities-page-intro" id="facilities-collection"><p className="section-kicker">INTRODUCING OUR WORLD-CLASS FACILITIES</p><h2>Every Comfort. Every Indulgence.<br /><em>Flawlessly Delivered.</em></h2><p>From a warm welcome to moments of complete relaxation, our facilities are designed to make each part of your stay feel effortless. Discover spaces for unwinding, staying active, connecting, and celebrating.</p></section>
    <section className="facilities-page-list" data-tour="facilities-list" aria-label="Hotel facilities">{facilities.map((facility, index) => <article className={`facilities-page-row${index % 2 ? " reverse" : ""}`} key={facility.name} id={`facility-${index + 1}`}><div className="facilities-page-photo"><img src={facility.image} alt={facility.name} loading={index < 2 ? "eager" : "lazy"} /><span>0{index + 1}<i />06</span></div><div className="facilities-page-copy"><p className="section-kicker">{facility.name}</p><h2>{facility.heading}</h2><p>{facility.text}</p><a href="/rooms/#rooms-collection" className="facilities-page-link">MAKE YOUR STAY YOURS <span>↗</span></a></div></article>)}</section>
    <section className="facilities-page-amenities patterned"><div className="facilities-amenities-heading"><p className="section-kicker">EXPLORE OUR HOTEL AMENITIES</p><h2>Little luxuries.<br /><em>Lasting comfort.</em></h2><p>We strive to provide our guests with luxury, comfort, and tailor-made service. Explore the everyday essentials that help make your visit easy and enjoyable.</p></div><div className="facilities-page-amenity-grid">{amenities.map(([icon, title, text]) => <article key={title}><span>{icon}</span><h3>{title}</h3><p>{text}</p></article>)}</div></section>
    <section className="facilities-page-cta" id="facility-booking" data-tour="facilities-booking"><p className="section-kicker">YOUR STAY, YOUR WAY</p><h2>Make room for something<br /><em>remarkable.</em></h2><div><a href="/rooms/" className="facilities-cta-primary">EXPLORE OUR ROOMS <span>↗</span></a><a href={`tel:${siteConfig.hotel.primaryPhone}`} className="facilities-cta-secondary">CALL {siteConfig.hotel.primaryPhoneDisplay}</a></div></section>
  </div>;
}

function RoomsLandingPage({ onBook, rooms, cartRoomIds, availability }: { onBook: (room: Room) => void; rooms: Room[]; cartRoomIds: string[]; availability: Record<string, AvailabilityItem> }) {
  const [photoIndexByRoom, setPhotoIndexByRoom] = useState<Record<string, number>>({});
  const normalizeName = (value: string) => value.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
  type DisplayRoom = { id: string; name: string; shortName: string; price: number; guests: number; sizeSqft: number; size: string; bathrooms: string; image: string; imageUrls: string[]; description: string; source?: Room };
  const pageRooms: DisplayRoom[] = rooms.length ? rooms.map((liveRoom) => {
    const details = roomPageContent.find((room) => room.id === liveRoom.slug || normalizeName(room.shortName) === normalizeName(liveRoom.name));
    const imageUrls = (liveRoom.imageUrls?.length ? liveRoom.imageUrls : [liveRoom.imageUrl || details?.image || ""]).filter(Boolean);
    return {
      id: liveRoom.slug ?? details?.id ?? liveRoom.id, name: details?.name ?? liveRoom.name,
      shortName: details?.shortName ?? liveRoom.name, price: liveRoom.priceNaira, guests: liveRoom.maxGuests,
      sizeSqft: liveRoom.sizeSqft ?? details?.sizeSqft ?? 0, size: details?.size ?? (liveRoom.sizeSqft ? `${liveRoom.sizeSqft.toLocaleString("en-NG")} ft²` : "Room details available on request"),
      bathrooms: details?.bathrooms ?? "1 Bathroom", image: imageUrls[0] ?? details?.image ?? "", imageUrls,
      description: liveRoom.description || details?.description || "Thoughtfully designed for a comfortable stay at Regal Empire Luxury Hotel.", source: liveRoom,
    };
  }) : roomPageContent.map((room) => ({ ...room, imageUrls: [room.image] }));
  return <div className="rooms-page">
    <section className="rooms-page-hero" style={{ backgroundImage: `linear-gradient(90deg,rgba(5,5,5,.74),rgba(5,5,5,.24)),linear-gradient(0deg,rgba(5,5,5,.34),transparent 55%),url(${imageBase}/2026/05/OFI0807-scaled.webp)` }}>
      <div className="rooms-page-hero-copy"><p className="section-kicker">REGALEMPIRE · AUCHI</p><h1>Book Your Stay</h1><p>A stay infused with creativity and culture.</p><a href="#rooms-collection" className="rooms-page-hero-link">EXPLORE OUR ROOMS <span>↓</span></a></div>
      <span className="rooms-page-hero-caption">A SANCTUARY OF BESPOKE LUXURY</span>
    </section>
    <section className="rooms-intro" id="rooms-collection" data-tour="rooms-page-intro">
      <p className="section-kicker">VIEW OUR COLLECTION OF LUXURY</p><h2>Find the room that feels<br /><em>made for you.</em></h2>
      <h3>Explore our refined accommodation options and find the perfect space for your stay.</h3>
      <p>Whether you’re visiting for business, leisure, or a relaxing getaway, each space combines comfort, modern amenities, and warm hospitality to ensure a restful and memorable stay. With stylish interiors, dedicated connectivity, and carefully curated conveniences, every room offers exceptional value and comfort at its class level.</p>
      <nav className="room-category-nav" aria-label="Room categories" data-tour="rooms-category-nav">{pageRooms.map((room, index) => <a key={room.id} href={`#${room.id}`}><span>{String(index + 1).padStart(2, "0")}</span>{room.shortName}</a>)}</nav>
    </section>
    <section className="room-page-list" aria-label="Our rooms and suites">
      {pageRooms.map((room, index) => {
        const selectedPhotoIndex = photoIndexByRoom[room.id] ?? 0;
        const selectedPhoto = room.imageUrls[selectedPhotoIndex] ?? room.image;
        const bookingRoom: Room = room.source ?? { id: `10000000-0000-4000-8000-${String(index + 101).padStart(12, "0")}`, name: room.name, priceNaira: room.price, maxGuests: room.guests, sizeSqft: room.sizeSqft, imageUrl: room.image, imageUrls: room.imageUrls, description: room.description };
        return <article className={`room-page-card${index % 2 ? " is-reversed" : ""}`} id={room.id} key={room.id} data-tour={index === 0 ? "rooms-first-room" : undefined}>
          <div className="room-page-media"><div className="room-page-image-wrap"><img src={selectedPhoto} alt={`${room.shortName} at Regal Empire Luxury Hotel`} loading={index < 2 ? "eager" : "lazy"} /><span className="room-page-image-index">{String(index + 1).padStart(2, "0")}<i />{String(pageRooms.length).padStart(2, "0")}</span><span className="room-page-price">₦{room.price.toLocaleString("en-NG")} <small>/ NIGHT</small></span>{room.imageUrls.length > 1 && <div className="room-page-image-arrows" aria-label={`${room.shortName} photo navigation`}><button type="button" aria-label={`Previous ${room.shortName} photo`} onClick={() => setPhotoIndexByRoom((current) => ({ ...current, [room.id]: (selectedPhotoIndex - 1 + room.imageUrls.length) % room.imageUrls.length }))}>‹</button><button type="button" aria-label={`Next ${room.shortName} photo`} onClick={() => setPhotoIndexByRoom((current) => ({ ...current, [room.id]: (selectedPhotoIndex + 1) % room.imageUrls.length }))}>›</button></div>}</div>{room.imageUrls.length > 1 && <div className="room-page-gallery"><div className="room-page-gallery-heading"><span>ROOM GALLERY</span><span>{String(selectedPhotoIndex + 1).padStart(2, "0")} <i /> {String(room.imageUrls.length).padStart(2, "0")}</span></div><div className="room-page-thumbnails" aria-label={`${room.shortName} photos`}>{room.imageUrls.map((image, photoIndex) => <button type="button" key={image} aria-label={`Show ${room.shortName} photo ${photoIndex + 1}`} aria-pressed={selectedPhotoIndex === photoIndex} onClick={() => setPhotoIndexByRoom((current) => ({ ...current, [room.id]: photoIndex }))}><img src={image} alt="" loading="lazy" /></button>)}</div></div>}</div>
          <div className="room-page-copy"><p className="section-kicker">DESIGNED FOR COMFORT &amp; CONVENIENCE</p><h2>{room.name}</h2><p className="room-page-description">{room.description}</p><ul className="room-page-facts"><li><span>⌂</span>{room.size}</li><li><span>♙</span>{room.guests} Guests</li><li><span>▰</span>1 Bed</li><li><span>◒</span>{room.bathrooms}</li><li><span>⌁</span>Free Wi-Fi</li><li><span>❄</span>Air Conditioning</li></ul><a className="room-page-phone" href={`tel:${siteConfig.hotel.primaryPhone}`}><span>CALL US FOR MORE INFORMATION</span>{siteConfig.hotel.primaryPhoneDisplay}</a>{availability[bookingRoom.id]?.available ? cartRoomIds.includes(bookingRoom.id) ? <button type="button" className="room-page-cta is-in-cart" disabled>ALREADY IN CART <span>✓</span></button> : <button type="button" data-tour={index === 0 ? "rooms-book-button" : undefined} className="room-page-cta" onClick={() => onBook(bookingRoom)}>BOOK NOW <span>↗</span></button> : <div className="room-page-unavailable"><span data-tour={index === 0 ? "rooms-book-button" : undefined} className="room-page-cta room-page-cta-link" aria-disabled="true">{availability[bookingRoom.id]?.reason === "no_inventory" ? "NO ROOMS IN HOTEL INVENTORY" : availability[bookingRoom.id]?.reason === "guest_capacity" ? "DOES NOT FIT GUEST COUNT" : availability[bookingRoom.id]?.reason === "fully_booked" ? "FULLY BOOKED FOR THESE DATES" : "CHECK DATES TO CONTINUE"}</span><small>{availability[bookingRoom.id]?.reason === "no_inventory" ? "This room category has no physical rooms set up yet." : availability[bookingRoom.id]?.reason === "guest_capacity" ? `This room accommodates up to ${room.guests} guests.` : availability[bookingRoom.id]?.reason === "fully_booked" ? "All rooms in this category are allocated for your selected dates. Try different dates." : "Check availability from the booking bar above."}</small></div>}</div>
        </article>;
      })}
    </section>
    <section className="room-page-amenities patterned"><div className="room-amenities-heading"><p className="section-kicker">THE ESSENTIAL IN-ROOM AMENITIES</p><h2>Everything you need.<br /><em>Thoughtfully provided.</em></h2><p>Enjoy a carefully curated selection of modern amenities designed to make your stay comfortable, convenient, and relaxing. From dedicated high-speed Wi-Fi and Smart TV entertainment to air conditioning, complimentary Netflix access, and in-room essentials, every detail is thoughtfully provided.</p></div><div className="room-page-amenity-grid">{roomPageAmenities.map(([icon, title, text]) => <article key={title}><span>{icon}</span><h3>{title}</h3><p>{text}</p></article>)}</div></section>
  </div>;
}

export default function App() {
  return window.location.pathname.startsWith("/admin") ? <AdminApp /> : <PublicSite />;
}
