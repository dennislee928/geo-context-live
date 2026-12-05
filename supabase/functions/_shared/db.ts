// Database access. Every function uses the admin (service_role) client: the
// anon/authenticated roles have no privileges, so what leaves the database is
// decided entirely by the SQL functions and these handlers.
//
// database.types.ts is generated from the schema:
//   supabase gen types typescript --local --schema public > supabase/functions/_shared/database.types.ts
import { createAdminClient } from "@supabase/server/core";
import type { Database } from "./database.types.ts";
import { fromPostgres } from "./http.ts";

type Admin = ReturnType<typeof createAdminClient<Database>>;
type Functions = Database["public"]["Functions"];

let client: Admin | null = null;

export function admin(): Admin {
  client ??= createAdminClient<Database>();
  return client;
}

/** Calls a SQL function and maps database errors to HTTP errors. */
export async function rpc<Name extends keyof Functions & string>(
  name: Name,
  args: Functions[Name]["Args"],
): Promise<Functions[Name]["Returns"]> {
  const { data, error } = await admin().rpc(name, args);
  if (error) throw fromPostgres(error);
  return data as Functions[Name]["Returns"];
}
