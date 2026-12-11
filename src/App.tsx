import { FormEvent, useEffect, useRef, useState } from "react";

type Room = {
  id: string;
  name: string;
  priceNaira: number;
  maxGuests: number;
  sizeSqft: number;
  imageUrl: string;
  description: string;
};
type BookingResponse = { message?: string; error?: string };

const imageBase = "https://regalempireluxuryhotel.com/wp-content/uploads";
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
const logo = `${imageBase}/2026/05/regalempirelogo_nobg-255x255.webp`;
const toDateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const shiftDate = (date: Date, days: number) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };

function App() {
  const [rooms, setRooms] = useState(fallbackRooms);
  const [roomSlide, setRoomSlide] = useState(0);
  const [roomVideoOpen, setRoomVideoOpen] = useState(false);
  const [activeTestimonial, setActiveTestimonial] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [checkIn, setCheckIn] = useState(() => toDateValue(new Date()));
  const [checkOut, setCheckOut] = useState(() => toDateValue(shiftDate(new Date(), 1)));
  const [activeDateField, setActiveDateField] = useState<"checkIn" | "checkOut" | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(() => { const today = new Date(); return new Date(today.getFullYear(), today.getMonth(), 1); });
  const availabilityRef = useRef<HTMLFormElement>(null);
  const facilityListRef = useRef<HTMLDivElement>(null);
  const [guestCount, setGuestCount] = useState("1");
  const [guestChildren, setGuestChildren] = useState(0);
  const guestPickerRef = useRef<HTMLDetailsElement>(null);
  const [availabilityMessage, setAvailabilityMessage] = useState("");
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [bookingMessage, setBookingMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const activeCarouselRoom = rooms[roomSlide % rooms.length] ?? fallbackRooms[0];
  const previousCarouselRoom = rooms[(roomSlide - 1 + rooms.length) % rooms.length] ?? fallbackRooms[0];
  const nextCarouselRoom = rooms[(roomSlide + 1) % rooms.length] ?? fallbackRooms[0];

  useEffect(() => {
    fetch("/api/rooms").then(async (res) => {
      if (!res.ok) return;
      const data = await res.json() as Room[];
      if (data.length) setRooms(data);
    }).catch(() => undefined);
  }, []);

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
    setAvailabilityMessage("Choose your preferred room below to request these dates.");
    document.getElementById("rooms")?.scrollIntoView({ behavior: "smooth" });
  }

  async function submitBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeRoom) return;
    setBookingMessage("");
    setSubmitting(true);
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      const response = await fetch("/api/bookings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, roomId: activeRoom.id, checkIn, checkOut, guests: Number(guestCount) + guestChildren }) });
      const result = await response.json() as BookingResponse;
      setBookingMessage(response.ok ? result.message ?? "Your stay request has been received." : result.error ?? "Please check your details and try again.");
      if (response.ok) form.reset();
    } catch {
      setBookingMessage("We couldn’t send your request just now. Please call +234 816 352 9281.");
    } finally {
      setSubmitting(false);
    }
  }

  return <>
    <div className={`contact-bar${menuOpen ? " is-hidden" : ""}`}><a href="https://maps.app.goo.gl/T3n7FaqAQtq2rFog9" target="_blank" rel="noreferrer">KM 132 AUCHI-OKENE EXPRESSWAY, AUCHI, EDO STATE</a><div className="contact-right"><a href="tel:+2348163529281">TEL: +2348163529281</a><a href="tel:+2347050257165">+234705 025 7165</a><div className="social-links"><a href="https://facebook.com/RegalEmpireLuxuryHotel" aria-label="Facebook" target="_blank" rel="noreferrer">f</a><a href="https://tiktok.com/@regalempireluxuryhotel._" aria-label="TikTok" target="_blank" rel="noreferrer">♪</a><a href="https://instagram.com/regalempireluxuryhotel/" aria-label="Instagram" target="_blank" rel="noreferrer">◎</a></div></div></div>
    <header className={`site-header${scrolled ? " is-scrolled" : ""}`}>
      <button className={`menu-trigger${menuOpen ? " is-open" : ""}`} onClick={() => setMenuOpen(!menuOpen)} aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="full-navigation"><span /><span /><span /></button>
      <nav className="primary-menu" aria-label="Primary navigation">
        <a className="current" href="#home">HOME</a><a href="#rooms">ROOMS</a>
        <details className="nav-dropdown" onMouseEnter={(event) => { event.currentTarget.open = true; }} onMouseLeave={(event) => { event.currentTarget.open = false; }}>
          <summary>FACILITIES <span>⌄</span></summary>
          <div className="dropdown-panel"><a href="#facilities">Facilities</a><a href="#dining">Our Restaurant</a><a href="#dining">NewYorker by Regal</a><a href="#amenities">Lavish Relaxation</a></div>
        </details>
        <details className="nav-dropdown" onMouseEnter={(event) => { event.currentTarget.open = true; }} onMouseLeave={(event) => { event.currentTarget.open = false; }}>
          <summary>ABOUT US <span>⌄</span></summary>
          <div className="dropdown-panel"><a href="#story">About Us</a><a href="#contact">Contact</a><a href="#gallery">Gallery</a></div>
        </details>
      </nav>
      <a className="logo-link" href="#home" aria-label="Regal Empire Luxury Hotel home"><img src={logo} alt="Regal Empire Luxury Hotel" /></a>
      <button className="header-book" onClick={() => document.getElementById("booking")?.scrollIntoView({ behavior: "smooth" })}>Book Now</button>
      <nav id="full-navigation" className={menuOpen ? "site-menu open" : "site-menu"} aria-label="Full navigation" aria-hidden={!menuOpen}>
        <button type="button" className="menu-close" onPointerDown={() => setMenuOpen(false)} onClick={() => setMenuOpen(false)} aria-label="Close menu"><span aria-hidden="true">×</span></button>
        <div className="menu-topline">
          <a className="menu-address" href="https://maps.app.goo.gl/T3n7FaqAQtq2rFog9" target="_blank" rel="noreferrer">KM 132 AUCHI-OKENE EXPRESSWAY, AUCHI, EDO STATE</a>
          <div className="menu-contact"><a href="tel:+2348163529281">+234 816 352 9281</a><a href="tel:+2347050257165">+234 705 025 7165</a><a href="mailto:info@regalempire.org">INFO@REGALEMPIRE.ORG</a></div>
          <div className="menu-socials" aria-label="Social media"><a href="https://facebook.com/RegalEmpireLuxuryHotel" aria-label="Facebook" target="_blank" rel="noreferrer">f</a><a href="https://tiktok.com/@regalempireluxuryhotel._" aria-label="TikTok" target="_blank" rel="noreferrer">♪</a><a href="https://instagram.com/regalempireluxuryhotel/" aria-label="Instagram" target="_blank" rel="noreferrer">◎</a></div>
        </div>
        <div className="menu-content">
          <div className="menu-feature"><img src={facilities[0].image} alt="The grand lobby at Regal Empire Luxury Hotel" /><div><span>REGAL EMPIRE LUXURY HOTEL</span><p>A sanctuary of bespoke luxury in Auchi.</p><a href="https://maps.app.goo.gl/T3n7FaqAQtq2rFog9" target="_blank" rel="noreferrer">VIEW LOCATION <b>↗</b></a></div></div>
          <div className="menu-links">
            <a href="#home" onClick={() => setMenuOpen(false)}><span className="menu-index">01</span> HOME</a>
            <a href="#rooms" onClick={() => setMenuOpen(false)}><span className="menu-index">02</span> ROOMS</a>
            <details className="menu-group">
              <summary><span><span className="menu-index">03</span> <a href="#facilities" onClick={() => setMenuOpen(false)}>FACILITIES</a></span><span className="menu-chevron">⌄</span></summary>
              <div className="menu-sub-links"><a href="#dining" onClick={() => setMenuOpen(false)}>Our Restaurant</a><a href="#dining" onClick={() => setMenuOpen(false)}>NewYorker by Regal</a><a href="#amenities" onClick={() => setMenuOpen(false)}>Lavish Relaxation</a></div>
            </details>
            <details className="menu-group">
              <summary><span><span className="menu-index">04</span> <a href="#story" onClick={() => setMenuOpen(false)}>ABOUT US</a></span><span className="menu-chevron">⌄</span></summary>
              <div className="menu-sub-links"><a href="#story" onClick={() => setMenuOpen(false)}>About Us</a><a href="#contact" onClick={() => setMenuOpen(false)}>Contact</a><a href="#gallery" onClick={() => setMenuOpen(false)}>Gallery</a></div>
            </details>
            <a className="menu-availability" href="#booking" onClick={() => setMenuOpen(false)}>CHECK AVAILABILITY <span>↗</span></a>
          </div>
        </div>
      </nav>
      {menuOpen && <button className="menu-shade" onClick={() => setMenuOpen(false)} aria-label="Close navigation" />}
    </header>

    <main>
      <section className="hero" id="home">
        <video className="hero-video" autoPlay muted loop playsInline preload="auto" poster={facilities[0].image} aria-hidden="true"><source src={`${imageBase}/2026/07/homepage-video12.mp4`} type="video/mp4" /></video>
        <div className="hero-video-shade" />
        <div className="hero-copy"><p className="hero-welcome">WELCOME TO REGAL EMPIRE LUXURY HOTEL</p><h1>Redefining Hospitality and Excellence Based Luxury</h1></div>
        <form className="availability" id="booking" ref={availabilityRef} onSubmit={checkAvailability}>
          {(["checkIn", "checkOut"] as const).map((field) => {
            const isCheckIn = field === "checkIn";
            const dateValue = isCheckIn ? checkIn : checkOut;
            const open = activeDateField === field;
            return <div className={`booking-field date-field${open ? " is-active" : ""}`} key={field}>
              <span className="field-label">{isCheckIn ? "Check In" : "Check Out"}</span>
              <button type="button" className="booking-value" aria-label={`${isCheckIn ? "Check In" : "Check Out"}: ${dateValue}`} aria-expanded={open} onClick={() => { setActiveDateField(field); const date = new Date(`${dateValue}T00:00:00`); setCalendarMonth(new Date(date.getFullYear(), date.getMonth(), 1)); }}>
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
          <details className="booking-field guest-field" ref={guestPickerRef}>
            <summary className="guest-summary"><span className="field-label">Guests</span><span className="booking-value guest-value"><span>{guestCount} {Number(guestCount) === 1 ? "Adult" : "Adults"}, {guestChildren} {guestChildren === 1 ? "Child" : "Children"}</span><span className="booking-chevron" aria-hidden="true">⌄</span></span></summary>
            <div className="guest-picker">
              <div className="guest-picker-row"><span>Adults</span><div className="guest-stepper"><button type="button" aria-label="Remove one adult" disabled={Number(guestCount) <= 1} onClick={() => setGuestCount((value) => String(Math.max(1, Number(value) - 1)))}>−</button><output>{guestCount}</output><button type="button" aria-label="Add one adult" onClick={() => setGuestCount((value) => String(Math.min(50, Number(value) + 1)))}>+</button></div></div>
              <div className="guest-picker-row"><span>Children</span><div className="guest-stepper"><button type="button" aria-label="Remove one child" disabled={guestChildren <= 0} onClick={() => setGuestChildren((value) => Math.max(0, value - 1))}>−</button><output>{guestChildren}</output><button type="button" aria-label="Add one child" onClick={() => setGuestChildren((value) => Math.min(50, value + 1))}>+</button></div></div>
            </div>
          </details>
          <button type="submit">Check Availability</button>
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
        {activeCarouselRoom && <div className="room-carousel" aria-roledescription="carousel" aria-label="Hotel rooms">
          <div className="room-carousel-stage">
            <button className="room-peek room-peek-prev" type="button" aria-label={`Show ${previousCarouselRoom.name}`} onClick={() => setRoomSlide((slide) => (slide - 1 + rooms.length) % rooms.length)}><img src={previousCarouselRoom.imageUrl} alt="" loading="lazy" /><span className="room-peek-label"><b>{previousCarouselRoom.name}</b><small>₦{Number(previousCarouselRoom.priceNaira).toLocaleString("en-NG")} / Night</small></span></button>
            <div className="room-center-image" key={activeCarouselRoom.id}><img src={activeCarouselRoom.imageUrl} alt={`${activeCarouselRoom.name} at Regal Empire Luxury Hotel`} loading="lazy" /><span className="room-price"><b>₦{Number(activeCarouselRoom.priceNaira).toLocaleString("en-NG")}</b><small>/ Night</small></span></div>
            <button className="room-peek room-peek-next" type="button" aria-label={`Show ${nextCarouselRoom.name}`} onClick={() => setRoomSlide((slide) => (slide + 1) % rooms.length)}><img src={nextCarouselRoom.imageUrl} alt="" loading="lazy" /><span className="room-peek-label"><b>{nextCarouselRoom.name}</b><small>₦{Number(nextCarouselRoom.priceNaira).toLocaleString("en-NG")} / Night</small></span></button>
            <button className="room-carousel-arrow room-carousel-prev" type="button" aria-label="Previous room" onClick={() => setRoomSlide((slide) => (slide - 1 + rooms.length) % rooms.length)}>‹</button>
            <button className="room-carousel-arrow room-carousel-next" type="button" aria-label="Next room" onClick={() => setRoomSlide((slide) => (slide + 1) % rooms.length)}>›</button>
          </div>
          <div className="room-card-body room-current-details" aria-live="polite"><p className="room-card-kicker">DESIGNED FOR COMFORT &amp; CONVENIENCE</p><h3>{activeCarouselRoom.name}</h3><p className="room-description">{activeCarouselRoom.description}</p>
            <ul className="room-facts">{(roomFeatures[activeCarouselRoom.name] ?? [`${activeCarouselRoom.sizeSqft} ft²`, `${activeCarouselRoom.maxGuests} Guests`, "1 Bed", "Free WIFI", "Air Conditioning"]).map((feature) => <li key={feature}><span className="room-fact-icon" aria-hidden="true">{roomFeatureIcon(feature)}</span>{feature}</li>)}</ul>
            <button className="room-book" onClick={() => { setActiveRoom(activeCarouselRoom); setBookingMessage(""); }}>Discover This Room <span>↗</span></button>
          </div>
        </div>}
      </section>

      <section className="dining-section" id="dining"><div className="dining-photo"><img src={`${imageBase}/2026/05/OFI0591-scaled.webp`} alt="Dining at Regal Empire" loading="lazy" /><img src={`${imageBase}/2026/05/OFI0577-scaled.webp`} alt="The NewYorker by Regal" loading="lazy" /></div><div className="dining-copy"><p className="section-kicker">BON APPÉTIT AT REGAL EMPIRE</p><h2>A Culinary Journey<br /><em>Fit for Royalty</em></h2><p>Our master chefs craft exceptional dishes that celebrate international cuisine alongside the rich flavors of local indigenous traditions. Enjoy elegant dining, handcrafted cocktails at Newyorker by Regal, our poolside bar, or the comfort of private in-suite dining. Seasonal menus. Signature cocktails. Unforgettable dining experiences.</p><a className="gold-link" href="mailto:info@regalempire.org?subject=Restaurant%20menu">Explore Menu <span>↗</span></a><img className="dining-detail" src={`${imageBase}/2026/05/OFI0584-scaled.webp`} alt="A closer view of the restaurant at Regal Empire" loading="lazy" /></div></section>

      <section className="facilities-section" id="facilities"><div className="facilities-heading"><p className="section-kicker">INTRODUCING OUR WORLD-CLASS FACILITIES</p><h2>Every Comfort. Every Indulgence. <em>Flawlessly Delivered.</em></h2></div><div className="facility-list" ref={facilityListRef}>{facilities.map((facility, index) => <article className={`facility-row ${index % 2 ? "reverse" : ""}`} key={facility.name}><div className="facility-photo"><img src={facility.image} alt={facility.name} loading="lazy" /></div><div className="facility-copy"><p className="section-kicker">{facility.name}</p><h3>{facility.heading}</h3><p>{facility.text}</p><a href="#booking" className="gold-link">Discover More <span>↗</span></a></div></article>)}</div></section>

      <section className="amenities-section patterned" id="amenities"><div className="section-title"><p className="section-kicker">EXPLORE OUR HOTEL AMENITIES</p><h2>We strive to provide our guests with<br /><em>luxury, comfort & tailor-made service.</em></h2></div><div className="amenity-grid">{amenities.map(([icon, title, text]) => <article className="amenity-card" key={title}><span>{icon}</span><h3>{title}</h3><p>{text}</p></article>)}</div></section>

      <section className="reviews-section" aria-label="Hotel video and guest testimonials"><div className="review-feature"><div className="review-video"><iframe src="https://www.youtube-nocookie.com/embed/gA9GlboORfQ?rel=0&playsinline=1" title="Hotel Reviews — Regal Empire Luxury Hotel" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div><div className="review-quote-panel"><div className="stars" aria-label="Rated 5 out of 5">★★★★★</div><blockquote key={activeTestimonial} className="review-quote"><p>“{testimonials[activeTestimonial].text}”</p><cite>{testimonials[activeTestimonial].name}<span> — {testimonials[activeTestimonial].location}</span></cite></blockquote><div className="review-dots" aria-label="Choose a guest testimonial">{testimonials.map((testimonial, index) => <button key={testimonial.name} type="button" aria-label={`Show ${testimonial.name}'s testimonial`} aria-pressed={activeTestimonial === index} onClick={() => setActiveTestimonial(index)} />)}</div></div></div></section>

      <section className="tour-section patterned" id="gallery"><div className="section-title"><p className="section-kicker">RESORTS AND TOURS</p><h2>Tourist Attractions in Our Land</h2><p>You are in a city where people are never bored. Immerse yourself in local art exhibitions, neighbourhood events, seasonal activities and numerous parks.</p></div><div className="tour-grid">{attractions.map((place) => <article className="tour-card" key={place.name}><img src={place.image} alt={place.name} loading="lazy" /><div><p className="section-kicker">{place.category}</p><h3>{place.name}</h3><p>{place.text}</p></div></article>)}</div></section>
    </main>

    <footer className="site-footer" id="contact"><div className="footer-grid"><div className="footer-about"><img src={logo} alt="Regal Empire Luxury Hotel" /><h2>Regal Empire Luxury Hotel</h2><p>Regal Empire Luxury Hotel is a premier luxury destination located at KM 132 Auchi-Okene Expressway, Auchi, Edo State, Nigeria. We blend world-class hospitality with authentic indigenous warmth, offering bespoke suites, fine dining, wellness, and curated Edo State experiences.</p></div><div><h3>Reach Out</h3><a href="mailto:info@regalempire.org">info@regalempire.org</a><a href="tel:+2348163529281">+234 816 352 9281</a><a href="tel:+2347050257165">+234 705 025 7165</a><a href="https://maps.app.goo.gl/T3n7FaqAQtq2rFog9" target="_blank" rel="noreferrer">Get Directions ↗</a></div><div><h3>Quick Links</h3><a href="#home">Home</a><a href="#rooms">Rooms</a><a href="#facilities">Facilities</a><a href="#story">About Us</a><a href="#dining">Our Restaurant</a></div><div><h3>Stay Connected</h3><a href="https://facebook.com/RegalEmpireLuxuryHotel" target="_blank" rel="noreferrer">Facebook ↗</a><a href="https://instagram.com/regalempireluxuryhotel/" target="_blank" rel="noreferrer">Instagram ↗</a><a href="https://tiktok.com/@regalempireluxuryhotel._" target="_blank" rel="noreferrer">TikTok ↗</a></div></div><div className="footer-bottom"><span>© 2026 Regal Empire Luxury Hotel. All Rights Reserved.</span><div><a href="https://regalempireluxuryhotel.com/privacy-policy/">Privacy Policy</a><a href="https://regalempireluxuryhotel.com/cancellation-policy/">Cancellation Policy</a><a href="https://regalempireluxuryhotel.com/terms-and-conditions/">Terms & Conditions</a><a href="https://regalempireluxuryhotel.com/refund_policy/">Refund Policy</a></div></div></footer>

    {roomVideoOpen && <div className="room-video-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRoomVideoOpen(false); }}><section className="room-video-dialog" role="dialog" aria-modal="true" aria-label="Regal Empire room video"><button type="button" className="room-video-close" onClick={() => setRoomVideoOpen(false)} aria-label="Close room video">×</button><iframe src="https://www.youtube-nocookie.com/embed/zC2_OU5JeTM?autoplay=1&playsinline=1" title="Regal Empire Luxury Hotel room video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></section></div>}
    {activeRoom && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setActiveRoom(null); }}><section className="booking-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="modal-close" onClick={() => setActiveRoom(null)} aria-label="Close booking form">×</button><p className="section-kicker">RESERVE YOUR STAY</p><h2 id="modal-title">{activeRoom.name}</h2><p className="modal-price">₦{Number(activeRoom.priceNaira).toLocaleString("en-NG")} / Night</p><form onSubmit={submitBooking}><label>Full name<input name="guestName" autoComplete="name" required /></label><label>Email address<input name="email" type="email" autoComplete="email" required /></label><label>Phone number<input name="phone" type="tel" autoComplete="tel" required /></label><div className="modal-dates"><label>Check In<input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} required /></label><label>Check Out<input type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} required /></label></div><label>Guests<select value={guestCount} onChange={(e) => setGuestCount(e.target.value)}><option value="1">1 Adult</option><option value="2">2 Adults</option><option value="3">3 Guests</option></select></label><button className="modal-submit" disabled={submitting}>{submitting ? "Sending…" : "Book Your Stay Now"}</button>{bookingMessage && <p className="modal-message" role="status">{bookingMessage}</p>}</form></section></div>}
    <nav className="floating-socials" aria-label="Connect with Regal Empire">
      <a className="floating-social instagram" href="https://instagram.com/regalempireluxuryhotel/" target="_blank" rel="noreferrer" aria-label="Visit Regal Empire on Instagram">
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

export default App;
