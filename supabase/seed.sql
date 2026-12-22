-- Starter campaigns for PostPay (idempotent: only inserts when table is empty)
insert into public.postpay_campaigns (
  advertiser_name,
  title,
  target_url,
  brief,
  networks,
  total_budget,
  remaining_budget,
  status
)
select * from (
  values
    (
      'Kova Brew Co.',
      'Cold Brew Concentrate Launch Drop',
      'https://kovabrew.in/launch',
      'Share our launch link with a 1-2 line review or morning routine clip. Keep the post public for at least 48 hours and include #KovaBrew.',
      '{"instagram": 120, "x": 65, "youtube": 240, "threads": 55}'::jsonb,
      12000.00::numeric,
      12000.00::numeric,
      'active'
    ),
    (
      'FinLedger India',
      'Free GST Invoice Maker for Freelancers',
      'https://finledger.app/gst-free',
      'Highlight zero-watermark GST invoicing for Indian freelancers. Tag @FinLedgerIN and include the exact target link in your post or pinned reply.',
      '{"linkedin": 110, "x": 75, "reddit": 95, "telegram": 85}'::jsonb,
      8500.00::numeric,
      8500.00::numeric,
      'active'
    ),
    (
      'AeroStep Running',
      'Monsoon Trail Shoes — Early Bird 30% Off',
      'https://aerostep.store/monsoon',
      'Great for fitness, running, and gear pages. Mention 30% early bird discount and link directly to the Monsoon collection.',
      '{"instagram": 150, "youtube": 300, "facebook": 70}'::jsonb,
      15000.00::numeric,
      15000.00::numeric,
      'active'
    )
) as v(advertiser_name, title, target_url, brief, networks, total_budget, remaining_budget, status)
where not exists (select 1 from public.postpay_campaigns limit 1);
