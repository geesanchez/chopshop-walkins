const mainSiteUrl = (
  process.env.NEXT_PUBLIC_MAIN_SITE_URL || "https://thechopshopwatsonville.com"
).replace(/\/$/, "");

export const SHOP = {
  name: "The Chop Shop",
  phone: "(831) 319-1824",
  phoneTel: "tel:8313191824",
  address: "501b Main St, Watsonville CA 95076",
  mapsUrl:
    "https://www.google.com/maps/search/?api=1&query=The+Chop+Shop+Barbershop+501b+Main+St+Watsonville+CA+95076",
  hours: {
    weekday: "Tue–Fri: 10 AM – 6 PM",
    saturday: "Saturday: 10 AM – 3 PM",
    closed: "Sun–Mon: Closed",
    short: "Tue–Fri 10AM–6PM · Sat 10AM–3PM",
  },
  bookingUrl: "https://booksy.com/en-us/dl/show-business/1482098",
  mainSiteUrl,
  domain: "https://queue.thechopshopwatsonville.com",
} as const;
