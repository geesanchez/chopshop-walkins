import { createClient } from "@supabase/supabase-js";

const isDemo = process.env.NEXT_PUBLIC_DEMO_MODE === "true";
const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  (isDemo ? "https://demo-only.supabase.co" : "");
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  (isDemo ? "demo-only-anon-key" : "");

export const supabase = createClient(
  supabaseUrl || "https://placeholder.supabase.co",
  supabaseAnonKey || "placeholder-anon-key"
);
