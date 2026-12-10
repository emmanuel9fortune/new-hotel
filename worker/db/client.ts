import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export function getDb(connectionString: string) {
  const client = postgres(connectionString, { max: 1, fetch_types: false });
  return drizzle(client);
}
