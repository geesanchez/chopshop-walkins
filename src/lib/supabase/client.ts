import { createClient } from "@supabase/supabase-js";
import { IS_DEMO_CLIENT } from "@/lib/demo-mode";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  (IS_DEMO_CLIENT ? "https://demo-only.supabase.co" : "");
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  (IS_DEMO_CLIENT ? "demo-only-anon-key" : "");

export const supabase = createClient(
  supabaseUrl || "https://placeholder.supabase.co",
  supabaseAnonKey || "placeholder-anon-key"
);
