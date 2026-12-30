# ShareBite — Food Donation & Distribution Platform

A real-world, Supabase-backed community food donation platform where **every registered user can act as both a Donor and a Receiver**.

## Key Features

- **Unified Authentication (Supabase Auth):** Sign up and sign in with name, email, and password. Individual profiles, secure logout, and strict Row Level Security (RLS).
- **Food Donation System:** Publish surplus food with item name, description, quantity + unit, category (`Cooked Food`, `Raw Food`, `Packaged Food`, etc.), availability window (`Available From` / `Available Until`), pickup address, optional GPS pin, optional photo upload (Supabase Storage with JPEG compression fallback), and donor contact info. Donors can edit or cancel listings anytime.
- **Live Available Food & Partial Acceptance:** Dedicated `Available Food` page showing only active, non-expired, uncancelled listings with real-time updates (Supabase Realtime). Receivers can accept full or partial quantities atomically (`FOR UPDATE` row lock prevents double-claiming).
- **Unique Single-Use QR Code Verification:**
  - **Donor side:** Displays a unique QR code (plus 6-character manual fallback code) for each reservation. Raw secrets live in `public.reservation_qr_secrets` with **donor-only RLS** and are hashed (`SHA-256`) on `public.reservations`.
  - **Receiver side:** Scan using the live camera (`html5-qrcode`), upload a QR image, or enter the fallback code. Verified once atomically via `verify_pickup_qr`, marking the reservation **Successfully Received** and invalidating the QR permanently.
- **Automatic Thank-You Messages:** Automatically sends the default thank-you note (plus an optional personal message) to the donor's Notifications and saves it in transaction history.
- **Configurable Rewards, Badges & Leaderboard:** Awards `10` points **strictly once per verified donation** (enforced via `UNIQUE (donation_id)` on `reward_ledger`), unlocks **Food Hero (5)**, **Community Champion (10)**, and **Super Donor (25)** badges, and updates the live leaderboard.
- **Zero Test Data:** No hardcoded dummy accounts, fake donations, or fabricated metrics.

## Setup (Supabase + Vercel)

1. **Apply the database schema**
   - Open **Supabase Dashboard → SQL Editor → New Query**.
   - Paste the entire contents of [`supabase/schema.sql`](./supabase/schema.sql) and click **Run**.
   - *(Optional for faster testing)* Under **Authentication → Providers → Email**, toggle **Confirm email** off if you want newly registered users signed in immediately without email confirmation.
2. **Environment variables on Vercel**
   - Copy `.env.example` for local dev (`.env.local`) or add in **Vercel → Project Settings → Environment Variables**:
     - `VITE_SUPABASE_URL` — your Supabase project URL
     - `VITE_SUPABASE_ANON_KEY` — your Supabase publishable/anon key *(never the `service_role` / secret key!)*
3. **Run locally**
   ```bash
   npm install
   npm run dev
   ```
4. **Test & Build**
   ```bash
   npm test
   npm run build
   ```
