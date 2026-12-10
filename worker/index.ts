import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { bookings, rooms } from "./db/schema";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.get("/health", (c) => c.json({ status: "ok", service: "regal-empire-api" }));

app.get("/rooms", async (c) => {
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    return c.json(await db.select().from(rooms).orderBy(rooms.priceNaira));
  } catch (error) {
    console.error("Room listing failed", error);
    return c.json({ error: "Room listings are temporarily unavailable." }, 503);
  }
});

app.post("/bookings", async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const guestName = typeof body?.guestName === "string" ? body.guestName.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const roomId = typeof body?.roomId === "string" ? body.roomId : "";
  const checkIn = typeof body?.checkIn === "string" ? body.checkIn : "";
  const checkOut = typeof body?.checkOut === "string" ? body.checkOut : "";
  const guests = Number(body?.guests);

  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!guestName || guestName.length > 160 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 || !phone || phone.length > 32 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(roomId) || !validDate(checkIn) || !validDate(checkOut) || checkOut <= checkIn || !Number.isInteger(guests) || guests < 1 || guests > 10) {
    return c.json({ error: "Please check your contact details, room, guest count and travel dates." }, 400);
  }

  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    const room = await db.select().from(rooms).where(eq(rooms.id, roomId)).limit(1);
    if (!room[0]) return c.json({ error: "Please select an available room." }, 404);
    if (guests > room[0].maxGuests) return c.json({ error: `This room accommodates up to ${room[0].maxGuests} guests.` }, 400);
    const [booking] = await db.insert(bookings).values({ roomId, guestName, email, phone, checkIn, checkOut, guests }).returning({ id: bookings.id });
    return c.json({ id: booking.id, status: "requested", message: "Your stay request has been received. Our team will contact you to confirm availability." }, 201);
  } catch (error) {
    console.error("Booking request failed", error);
    return c.json({ error: "We could not save your request. Please try again shortly." }, 503);
  }
});

export default app;
