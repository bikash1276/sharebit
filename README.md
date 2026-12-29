# ShareBite — Community Food Donation & GPS Pickup Platform

ShareBite is a responsive food donation website with **Donor**, **Member**, and **Admin Approver** portals, live donation pop-ups with **GPS coordinates**, **camera / photo upload**, **pickup-by date & time scheduling**, **member ID approval**, **pickup verification codes**, **donor ratings**, and optional **Supabase** cloud sync.

## Test IDs (All Portals)

| Portal | Test ID | Passcode | Purpose |
| --- | --- | --- | --- |
| **Admin Approver** | `ADMIN-001` | `admin123` | Approve or reject pending members, inspect all data & audit logs |
| **Donor** | `DONOR-101` | `donor123` | Top-left profile & donated count, post food with camera + pickup date/time + GPS |
| **Donor (Bakery)** | `DONOR-102` | `donor123` | Second donor account with active bakery donations |
| **Member (Approved)** | `MEMBER-201` | `member123` | Browse pop-ups, accept food, view donor GPS pin & code, rate donors |
| **Member (Pending)** | `MEMBER-202` | `member123` | Blocked from accepting until approved by `ADMIN-001` |

## Run Locally

```bash
npm install
npm run dev      # Dev server on http://localhost:5173
npm test         # Run automated Vitest tests for all portals
npm run build    # Production build in dist/
```

## Connect Supabase (Optional Cloud Database)

1. Create a Supabase project and open **SQL Editor**.
2. Paste and run [`supabase/schema.sql`](./supabase/schema.sql).
3. Copy `.env.example` to `.env.local` and fill in:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY` (public anon key only)
4. Or click **Cloud Setup** directly inside the ShareBite website header to save and test your Supabase connection in the browser.

## Deploy to Vercel

1. Push this folder to a GitHub repository.
2. Import the repository in **Vercel**.
3. `vercel.json` is already configured (`npm run build` → `dist`).
4. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel Project Settings → Environment Variables (optional).
5. Deploy!
