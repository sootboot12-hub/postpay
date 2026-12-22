# PostPay — Social Post-to-Earn Website (Supabase + UPI)

**Live Demo (GitHub Pages):** https://sootboot12-hub.github.io/postpay/

PostPay connects **Advertisers** who want their links posted across social networks with **Posters** who earn fixed per-post payouts via **UPI**.

## Features

### 1. Advertisers Section
- **Link to Advertise**: Submit the target URL with optional posting brief/hashtags.
- **Preferred Social Networks & Per-Network Rate Card**: Multi-select from Instagram, X (Twitter), YouTube, LinkedIn, Facebook, Reddit, Threads, and Telegram, setting an individual ₹ payout per post for each selected network.
- **Total Budget & Live Capacity Estimator**: Set total campaign budget (₹), see min/max rate & estimated post capacity, and track live remaining budget.
- **Submissions Review & UPI Payout Queue**: Verify posted social links, open `upi://pay?...` directly or copy the poster's UPI ID, and Approve / Mark Paid (with UPI UTR reference) / Reject with atomic campaign budget deduction.

### 2. Posters (Earn) Section
- **Choose Advertiser Campaign**: Browse, search, filter by social network, and select which advertiser to work for, with 1-click Copy Link for the advertiser's target URL.
- **Submit Posted Link**: Pick from the selected advertiser's eligible social networks (showing exact ₹ payout), paste your published post link (with host-hint & duplicate protection), and claim your payout.
- **UPI Payout Settings**: Save account holder name, UPI ID (`name@okicici`, `name@ybl`, `name@paytm`, etc.), preferred UPI app, and optional mobile number directly to Supabase (`postpay_poster_profiles`).
- **Earnings Ledger**: Live tracking of Paid via UPI (₹), In Review (₹), and submission statuses.

## Quick Start with Supabase

1. **Create a Supabase project** at [supabase.com](https://supabase.com).
2. **Run the database schema**:
   - Open your Supabase Dashboard → **SQL Editor** → **New Query**.
   - Paste the contents of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
   - *(Optional)* Paste [`supabase/seed.sql`](supabase/seed.sql) and click **Run** to load 3 starter campaigns.
3. **Configure credentials** (choose either option):
   - **Option A (`.env` file)**:
     ```bash
     cp .env.example .env
     # Fill in SUPABASE_URL and SUPABASE_ANON_KEY from Project Settings -> API
     ```
   - **Option B (In-App UI)**: Start the server and click **Connect Supabase** in the top-right corner of the website.
4. **Start the website**:
   ```bash
   npm start
   ```
   Open `http://localhost:3000`.
