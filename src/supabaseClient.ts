import { createClient, SupabaseClient } from "@supabase/supabase-js";
import process from "node:process";
let supabaseInstance: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (supabaseInstance) {
    return supabaseInstance;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseKey = serviceRole || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl) {
    throw new Error(
      "SUPABASE_URL environment variable is not configured. Please add SUPABASE_URL to your env variables to connect to your Supabase project."
    );
  }

  if (!supabaseKey) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not configured on the API server."
    );
  }

  supabaseInstance = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(serviceRole ? {} : { global: { headers: { "x-admin-secret": process.env.ACTION_PASSWORD || "" } } })
  });
  return supabaseInstance;
}
