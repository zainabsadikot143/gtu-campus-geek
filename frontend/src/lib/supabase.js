import { createClient } from "@supabase/supabase-js"

const hosted = import.meta.env.PROD
export function campusFetch(input, options) {
  if (!hosted) return fetch(input, options)
  const url = new URL(input, location.origin)
  url.searchParams.set("route", url.pathname)
  return fetch("/api/gtu?" + url.searchParams, options)
}

// Keep hosted requests on the same origin. The server supplies the public client key.
export const supabase = hosted
  ? createClient("https://hwemxbditkobdymbhtsh.supabase.co", "gtu-web", {
      global: { fetch: campusFetch }, auth: { storageKey: "gtu-campus-web-v1" }
    })
  : createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
