-- Apply only to the actual Hill Financial database (public.haail_state).
-- No existing rows or balances are rewritten. Protect all update paths,
-- including old browser clients, cashier RPCs and administrator saves.
begin;
create schema if not exists haail_private;
revoke all on schema haail_private from public, anon, authenticated;

create or replace function haail_private.cashier_shift_key(value text)
returns text language sql immutable set search_path = '' as $$
  with k(s) as (
    select regexp_replace(translate(translate(translate(lower(btrim(coalesce(value,''))),
      '٠١٢٣٤٥٦٧٨٩','0123456789'),'۰۱۲۳۴۵۶۷۸۹','0123456789'),'أإآ','ااا'), '\s+', '', 'g')
  )
  select case
    when s in ('1','01','اول','الاول','شفت1','الشفت1','شفتالاول','الشفتالاول','صباحي','شفتصباحي') then '1'
    when s in ('2','02','ثاني','الثاني','شفت2','الشفت2','شفتالثاني','الشفتالثاني','مسائي','شفتمسائي') then '2'
    when s in ('1+2','2+1','1و2','2و1','1,2','2,1','1،2','2،1','الشفتينمعا','شفتينمعا','الشفتينمعاً','شفتينمعاً','اليومالكامل','دوامكامل') then '1+2'
    else s end from k;
$$;
create or replace function haail_private.cashier_name_key(value text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(coalesce(value,'')), '\s+', ' ', 'g'));
$$;

create or replace function haail_private.cashier_shift_overlap_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.data->'entries' is not distinct from old.data->'entries' then
    return new;
  end if;
  -- Compare coverage only, not amounts. Existing historical overlaps remain
  -- untouched; an amount correction or cancellation is still permitted.
  if exists (
    with before_matches as materialized (
      select distinct e #>> '{cashierMatch,id}' as id,
        e #>> '{cashierMatch,date}' as match_date,
        haail_private.cashier_name_key(e #>> '{cashierMatch,cashier}') as cashier,
        haail_private.cashier_shift_key(e #>> '{cashierMatch,shift}') as shift
      from jsonb_array_elements(coalesce(old.data->'entries','[]'::jsonb)) e
      where nullif(e #>> '{cashierMatch,id}', '') is not null
    ), after_matches as materialized (
      select distinct e #>> '{cashierMatch,id}' as id,
        e #>> '{cashierMatch,date}' as match_date,
        haail_private.cashier_name_key(e #>> '{cashierMatch,cashier}') as cashier,
        haail_private.cashier_shift_key(e #>> '{cashierMatch,shift}') as shift
      from jsonb_array_elements(coalesce(new.data->'entries','[]'::jsonb)) e
      where nullif(e #>> '{cashierMatch,id}', '') is not null
    ), changed as (
      select a.* from after_matches a
      where not exists (select 1 from before_matches b
        where b.id=a.id and b.match_date is not distinct from a.match_date
          and b.cashier=a.cashier and b.shift=a.shift)
    )
    select 1 from changed a join after_matches b
      on a.id<>b.id and a.match_date=b.match_date and a.cashier=b.cashier
    where a.cashier<>'' and (a.shift='1+2' or b.shift='1+2'
      or (a.shift<>'' and a.shift=b.shift))
  ) then
    raise exception 'توجد مطابقة متداخلة لنفس الكاشير والتاريخ؛ راجع المطابقات المحفوظة أولاً'
      using errcode='23505';
  end if;
  return new;
end;
$$;
revoke all on function haail_private.cashier_shift_key(text) from public, anon, authenticated;
revoke all on function haail_private.cashier_name_key(text) from public, anon, authenticated;
revoke all on function haail_private.cashier_shift_overlap_guard() from public, anon, authenticated;

drop trigger if exists haail_cashier_shift_overlap on public.haail_state;
create trigger haail_cashier_shift_overlap before update of data on public.haail_state
  for each row execute function haail_private.cashier_shift_overlap_guard();

-- No ledger data exposed. The UI checks the server guard before a combined write.
create or replace function public.haail_cashier_combined_ready()
returns boolean language sql stable set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from pg_catalog.pg_trigger t
    where t.tgrelid=pg_catalog.to_regclass('public.haail_state')
      and t.tgname='haail_cashier_shift_overlap'
      and t.tgfoid=pg_catalog.to_regprocedure('haail_private.cashier_shift_overlap_guard()')
      and t.tgenabled in ('O','A')
  );
$$;
revoke all on function public.haail_cashier_combined_ready() from public, anon, authenticated;
grant execute on function public.haail_cashier_combined_ready() to authenticated;
notify pgrst,'reload schema';
commit;
