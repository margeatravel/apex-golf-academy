-- Familiar and Apex Level are sold in billing_plans (tier_key family / apex) but
-- profiles rejected both values, so paying for them did not activate the plan.
alter table public.profiles drop constraint if exists profiles_plan_tier_check;
alter table public.profiles add constraint profiles_plan_tier_check
  check (plan_tier is null or plan_tier in ('free','member','advance','family','scratch','pro','apex','elite'));
