begin;
create or replace function public.haail_cashier_revenue_review(review_date date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare caller uuid := auth.uid(); date_key text; result jsonb;
begin
  if caller is null or not coalesce(public.haail_cashier_access(), false) then
    raise exception 'غير مخوّل بمراجعة إيرادات المطابقة' using errcode = '42501';
  end if;
  if review_date is null or review_date not between date '0001-01-01' and date '9999-12-31' then
    raise exception 'تاريخ المراجعة غير صحيح' using errcode = '22023';
  end if;
  date_key := to_char(review_date, 'YYYY-MM-DD');
  with entries as materialized (
    select e from public.haail_state as s
    cross join lateral jsonb_array_elements(s.data->'entries') as item(e)
    where s.id = 1 and e->>'date' = date_key and e->>'type' = 'income'
      and nullif(e->>'cashierMatchId', '') is not null
  ), own_matches as (
    select distinct on (e->>'cashierMatchId')
      e->>'cashierMatchId' as match_id, e #>> '{cashierMatch,cashier}' as cashier,
      e #>> '{cashierMatch,shift}' as shift
    from entries
    where e #>> '{cashierMatch,recordedBy}' = caller::text
      and e #>> '{cashierMatch,date}' = date_key
      and e #>> '{cashierMatch,id}' = e->>'cashierMatchId'
    order by e->>'cashierMatchId'
  ), summaries as (
    select m.match_id, m.cashier, m.shift,
      coalesce(sum((e->>'amount')::numeric) filter (where e->>'method' = 'نقدي'), 0) as cash,
      coalesce(sum((e->>'amount')::numeric) filter (where e->>'method' = 'ماستر كارد'), 0) as master
    from own_matches m join entries on e->>'cashierMatchId' = m.match_id
    group by m.match_id, m.cashier, m.shift
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'date', date_key, 'cashier', s.cashier, 'shift', s.shift,
    'cash', s.cash, 'master', s.master
  ) order by s.shift, s.cashier, s.match_id), '[]'::jsonb)
  into result from summaries s;
  return result;
end;
$$;
revoke all on function public.haail_cashier_revenue_review(date) from public, anon, authenticated;
grant execute on function public.haail_cashier_revenue_review(date) to authenticated;
commit;
