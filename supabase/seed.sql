-- Starter campaigns for PostPay (idempotent: only inserts when table is empty)
insert into public.postpay_campaigns (
  advertiser_name,
  title,
  target_url,
  brief,
  generation_prompt,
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
      'Keep the post public for at least 48 hours and include #KovaBrew.',
      'cold brew concentrate you just mix with water or milk in 10 seconds at home, include #KovaBrew',
      '{"instagram": 120, "x": 65, "youtube": 240, "threads": 55}'::jsonb,
      12000.00::numeric,
      12000.00::numeric,
      'active'
    ),
    (
      'FinLedger India',
      'Free GST Invoice Maker for Freelancers',
      'https://finledger.app/gst-free',
      'Tag @FinLedgerIN and include the link.',
      'free GST invoice maker for Indian freelancers with no watermark, simpler than Excel, tag @FinLedgerIN',
      '{"linkedin": 110, "x": 75, "reddit": 95, "telegram": 85}'::jsonb,
      8500.00::numeric,
      8500.00::numeric,
      'active'
    ),
    (
      'AeroStep Running',
      'Monsoon Trail Shoes — Early Bird 30% Off',
      'https://aerostep.store/monsoon',
      'Mention the 30% early bird discount and include the store link.',
      'grippy waterproof running shoes for monsoon runs, currently 30% off early bird',
      '{"instagram": 150, "youtube": 300, "facebook": 70}'::jsonb,
      15000.00::numeric,
      15000.00::numeric,
      'active'
    )
) as v(advertiser_name, title, target_url, brief, generation_prompt, networks, total_budget, remaining_budget, status)
where not exists (select 1 from public.postpay_campaigns limit 1);
