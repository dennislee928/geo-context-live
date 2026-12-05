// Database access. Every function uses the admin (service_role) client: the
// anon/authenticated roles have no privileges, so what leaves the database is
// decided entirely by the SQL functions and these handlers.
import { createAdminClient } from "@supabase/server/core";
import { fromPostgres } from "./http.ts";

type Admin = ReturnType<typeof createAdminClient>;

let client: Admin | null = null;

export function admin(): Admin {
  client ??= createAdminClient();
  return client;
}

/** Calls a SQL function and maps database errors to HTTP errors. */
export async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  // No generated Database type: the SQL function names and arguments are
  // checked by the database itself (and by the pgTAP tests).
  const { data, error } = await admin().rpc(name as never, args as never);
  if (error) throw fromPostgres(error);
  return data as T;
}
