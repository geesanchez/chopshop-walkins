# Chop Shop walk-in queue

The walk-in line for The Chop Shop, a barbershop in Watsonville, CA. Customers join from a tablet in the shop or from their phone, barbers run the line from a staff dashboard, and a TV shows who's next and how long the wait is.

**Live:** [queue.thechopshopwatsonville.com](https://queue.thechopshopwatsonville.com)

<img src="docs/images/join.png" width="340" alt="The screen for joining the queue: 0 of 8 spots taken, SMS verification required, and a box for the customer's first name.">

<!--
Better demo, when you have ten minutes:
1. Start demo mode (see Setup). It uses made-up customers.
2. Open /staff and /display side by side.
3. Record about 15 seconds: call the next customer, watch the TV update, mark the cut done.
4. Save it as docs/images/demo.gif and swap it in above.
Don't record the live site. It shows real customers' names.
-->

## What it does

| Screen | Who uses it | What they do there |
|---|---|---|
| `/join` | Customers on their phone | Enter a name, verify by SMS, pick a service, then watch their place in line |
| `/kiosk` | Walk-ins at the shop | Join on a shared tablet that staff unlock with a PIN |
| `/staff` | Barbers | Call, finish, skip or remove customers, cap the line, open and close the shop, set who is taking walk-ins |
| `/display` | The TV on the wall | See the live line with wait estimates |

When a barber calls someone who joined by phone, that customer gets a text.

## How it's built

```mermaid
flowchart LR
  phone["/join<br>customer's phone"] --> api
  kiosk["/kiosk<br>shop tablet"] --> api
  staff["/staff<br>barbers"] --> api
  api["Next.js route handlers<br>validation, sessions,<br>rate limits"] --> db[("Postgres<br>on Supabase")]
  api --> sms["Twilio<br>codes and texts"]
  db -. live updates .-> screens["All four screens"]
```

Browsers can only read. Every write goes through a route handler that validates the input, checks who is asking, and then uses the server's database key. Joining, finishing a cut and moving someone back in line each run as a single Postgres function, so a failure halfway through can't leave the line in a bad state. Screens update through Supabase Realtime, with a 10-second poll as a backup. If the data is more than 25 seconds old, the TV says so.

**The decision I'd explain first:** the "is there room?" check lives in the database, behind a Postgres advisory lock. If the app did that check, two people joining in the same second could both see one open spot and both get it. With the lock, joins happen one at a time, so nobody shares a position and the line can't go past its cap.

### Security

- Joining by phone takes a Cloudflare Turnstile check and a Twilio code. Each verified code works for one join.
- PINs are hashed with scrypt. Sessions are signed, last 8 hours, and stop working when the PIN changes.
- Attempts are counted in Postgres: 10 PIN tries per IP address, and 3 codes and 5 code checks per phone number, every 15 minutes.
- The browser's database key can't read phone numbers or the PIN hash. Phone numbers are deleted when a visit ends.

More detail in [SECURITY.md](SECURITY.md).

## Tech stack

| Part | What it uses |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4, shadcn/ui |
| Data | Supabase: PostgreSQL, Realtime, row-level security |
| Text messages | Twilio Verify and Twilio Messaging |
| Validation | Zod |
| Hosting | Vercel, with a daily cleanup job |

## Setup

You need Node.js 20.9 or newer.

### Demo mode, no accounts needed

```bash
git clone https://github.com/geesanchez/chopshop-walkins.git
cd chopshop-walkins
npm install
NEXT_PUBLIC_DEMO_MODE=true npm run dev
```

Open [localhost:3000](http://localhost:3000). Demo mode runs in memory with made-up customers, and only in development. The demo PIN and SMS code are in [`src/lib/demo-store.ts`](src/lib/demo-store.ts).

### Full setup

1. Create a Supabase project, and a Twilio account with a Verify service.
2. In the Supabase SQL editor, run these files in this order. Edit the barber names in `seed.sql` first.

   ```text
   supabase/schema.sql
   supabase/seed.sql
   supabase/add-price.sql
   supabase/update-prices-durations.sql
   supabase/fix-anon-select-exposure.sql
   supabase/01-pre-deploy-schema.sql
   supabase/02-post-deploy-lockdown.sql
   ```

3. Create `.env.local`:

   ```env
   NEXT_PUBLIC_SUPABASE_URL=
   NEXT_PUBLIC_SUPABASE_ANON_KEY=
   SUPABASE_SERVICE_ROLE_KEY=
   STAFF_PIN=
   SESSION_SECRET=
   CRON_SECRET=
   NEXT_PUBLIC_TURNSTILE_SITE_KEY=
   TURNSTILE_SECRET_KEY=
   TWILIO_ACCOUNT_SID=
   TWILIO_AUTH_TOKEN=
   TWILIO_VERIFY_SERVICE_SID=
   TWILIO_PHONE_NUMBER=
   ```

   `STAFF_PIN` is only used for the first login. After that the app stores a hash. Use long random strings for `SESSION_SECRET` and `CRON_SECRET`.

4. Run `npm run dev` and log in at `/staff`. The shop starts closed, so open it there before trying to join.

<details>
<summary>Upgrading a shop that is already running</summary>

1. Wait for the verified PR preview to build. Apply [01-pre-deploy-schema.sql](supabase/01-pre-deploy-schema.sql) in the production Supabase SQL Editor. Verify the added columns, nullable cut-history barber, and Realtime publication. The existing app still needs its original `join_queue` permission at this point.
2. Deploy the server-verified join routes and confirm the production domains serve that deployment. Reload any kiosk or staff tabs opened before deployment so they load the current app. Staff and kiosk devices can sign back in with the same PIN.
3. Apply [02-post-deploy-lockdown.sql](supabase/02-post-deploy-lockdown.sql). Verify that only the server role can execute the current join RPC, the sensitive column grants remain restricted, and phone numbers are absent on terminal queue entries.

Both scripts can be rerun. The second script requires the new deployment to be live.

</details>

### Tests

```bash
npm test
npm run lint
```

There are 13 tests. Most of them read the source and SQL and fail if a safeguard is removed, such as browser code calling the join function directly. Ticket lookup is tested by running it.

## Roadmap

Not built yet:

- A CI test that fires many joins at once at a small cap and checks that no position repeats.
- A browser test of the whole visit (join, call, done) in demo mode.
- A page for the owner that charts `cut_history`, which is recorded today but not shown anywhere.

## License

All rights reserved. The source is public to read and isn't licensed for reuse.
