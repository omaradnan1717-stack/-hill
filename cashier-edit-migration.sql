create or replace function public.haail_cashier_edit_snapshot(target_id text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare caller uuid:=auth.uid(); linked jsonb; m jsonb;
begin
 if caller is null or not coalesce(public.haail_cashier_access(),false) then raise exception 'غير مخوّل بمراجعة المطابقة' using errcode='42501'; end if;
 if target_id is null or char_length(target_id)>128 then raise exception 'المطابقة غير صحيحة' using errcode='22023'; end if;
 select coalesce(jsonb_agg(e order by e->>'id'),'[]'::jsonb) into linked
 from public.haail_state s cross join lateral jsonb_array_elements(s.data->'entries') e
 where s.id=1 and e->>'cashierMatchId'=target_id;
 select e->'cashierMatch' into m from jsonb_array_elements(linked) e where e#>>'{cashierMatch,id}'=target_id;
 if m is null or (not public.haail_admin() and m->>'recordedBy' is distinct from caller::text) then
  raise exception 'المطابقة غير متاحة للتعديل بهذا الحساب' using errcode='42501';
 end if;
 return jsonb_build_object('id',target_id,'version',md5(linked::text),'cashier',m->>'cashier','shift',m->>'shift','date',m->>'date','total',(m->>'total')::bigint,'master',(m->>'master')::bigint,'opening',coalesce((m->>'opening')::bigint,0),'workerInvoices',coalesce((m->>'workerInvoices')::bigint,0));
end $$;

create or replace function public.haail_cashier_update_match(target_id text, expected_version text, total bigint, master bigint, opening bigint, worker_invoices bigint)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
 caller uuid:=auth.uid(); state_data jsonb; linked jsonb; m jsonb; corrected jsonb;
 cash_old jsonb; master_old jsonb; tmpl jsonb; row_data jsonb; new_rows jsonb:='[]'::jsonb; others jsonb;
 cash_amount bigint; old_cash bigint; old_master bigint; old_total bigint; old_open bigint; old_workers bigint;
 match_date text; new_note text; new_revision bigint; meta_count int; method_count int;
begin
 if caller is null or not coalesce(public.haail_cashier_access(),false) then raise exception 'هذا الحساب غير مخوّل بمطابقة الكاشير' using errcode='42501'; end if;
 if target_id is null or char_length(target_id)>128 or expected_version is null or char_length(expected_version)<>32
 or total is null or total not between 1 and 9007199254740991
 or master is null or master not between 0 and total
 or opening is null or opening not between 0 and total-master
 or worker_invoices is null or worker_invoices not between 0 and total-master-opening
 or total-opening-worker_invoices=0 then raise exception 'تحقق من مبالغ المطابقة' using errcode='22023'; end if;
 cash_amount:=total-master-opening-worker_invoices;
 select data into strict state_data from public.haail_state where id=1 for update;
 if not coalesce(public.haail_cashier_access(),false) then raise exception 'انتهى تخويل مطابقة الكاشير' using errcode='42501'; end if;
 select coalesce(jsonb_agg(e order by e->>'id'),'[]'::jsonb) into linked
 from jsonb_array_elements(state_data->'entries') e where e->>'cashierMatchId'=target_id;
 select count(*) into meta_count from jsonb_array_elements(linked) e where e?'cashierMatch';
 select e->'cashierMatch' into m from jsonb_array_elements(linked) e where e#>>'{cashierMatch,id}'=target_id;
 if m is null or (not public.haail_admin() and m->>'recordedBy' is distinct from caller::text) then
  raise exception 'المطابقة غير متاحة للتعديل بهذا الحساب' using errcode='42501';
 end if;
 match_date:=m->>'date';
 select count(distinct e->>'method') into method_count from jsonb_array_elements(linked)e;
 if meta_count<>1 or jsonb_array_length(linked) not between 1 and 2 or method_count<>jsonb_array_length(linked) or
 exists(select 1 from jsonb_array_elements(linked)e where e->>'type' is distinct from 'income'
 or e->>'date' is distinct from match_date or coalesce(e->>'method','') not in ('نقدي','ماستر كارد') or e->>'id' is null
 or (e->>'amount')::numeric is null or (e->>'amount')::numeric<=0
 or (e - array['amount','cashierMatch','cashierMatchId','category','created','date','id','method','note','type'])<>'{}'::jsonb) then
  raise exception 'هذه المطابقة تحتاج مراجعة المدير قبل تعديلها' using errcode='22023';
 end if;
 select e into cash_old from jsonb_array_elements(linked)e where e->>'method'='نقدي';
 select e into master_old from jsonb_array_elements(linked)e where e->>'method'='ماستر كارد';
 old_cash:=coalesce((cash_old->>'amount')::bigint,0);old_master:=coalesce((master_old->>'amount')::bigint,0);
 old_total:=(m->>'total')::bigint; old_open:=coalesce((m->>'opening')::bigint,0);old_workers:=coalesce((m->>'workerInvoices')::bigint,0);
 if old_total is null or old_total<>old_cash+old_master+old_open+old_workers or (m->>'master')::bigint is distinct from old_master then
  raise exception 'فرق بمبالغ المطابقة السابقة؛ يراجعها المدير أولاً' using errcode='22023';
 end if;
 -- A lost response can be retried without creating revenue again.
 if old_total=total and old_master=master and old_open=opening and old_workers=worker_invoices then
  return jsonb_build_object('id',target_id,'version',md5(linked::text),'unchanged',true);
 end if;
 if md5(linked::text)<>expected_version then raise exception 'تغيّرت المطابقة بعد فتحها؛ حدّث الجدول وافتحها مرة ثانية' using errcode='40001'; end if;
 corrected:=m||jsonb_build_object('total',total,'master',master,'opening',opening,'workerInvoices',worker_invoices);
 new_note:='مطابقة '||(m->>'cashier')||' — شفت '||(m->>'shift')||' — دخول الكاشير '||opening||' — فواتير العمال '||worker_invoices;
 tmpl:=(coalesce(cash_old,master_old) - array['amount','method','id','cashierMatch'])||jsonb_build_object('note',new_note);
 if cash_amount>0 then
  row_data:=coalesce(cash_old-'cashierMatch',tmpl||jsonb_build_object('id',gen_random_uuid(),'method','نقدي'))||jsonb_build_object('amount',cash_amount,'note',new_note,'cashierMatch',corrected);
  new_rows:=jsonb_build_array(row_data);
 end if;
 if master>0 then
  row_data:=coalesce(master_old-'cashierMatch',tmpl||jsonb_build_object('id',gen_random_uuid(),'method','ماستر كارد'))||jsonb_build_object('amount',master,'note',new_note);
  if cash_amount=0 then row_data:=row_data||jsonb_build_object('cashierMatch',corrected); end if;
  new_rows:=new_rows||jsonb_build_array(row_data);
 end if;
 select coalesce(jsonb_agg(e order by ord),'[]'::jsonb) into others from jsonb_array_elements(state_data->'entries') with ordinality x(e,ord) where e->>'cashierMatchId' is distinct from target_id;
 update public.haail_state set data=jsonb_set(state_data,'{entries}',others||new_rows),revision=revision+1 where id=1 returning revision into new_revision;
 insert into public.haail_audit(actor,actor_name,action,payload) values(caller,coalesce((select name from public.haail_users where user_id=caller),'موظف الكاشير'),'cashier_match_edit',jsonb_build_object('matchId',target_id,'before',linked,'after',new_rows,'revision',new_revision));
 return jsonb_build_object('id',target_id,'revision',new_revision,'unchanged',false);
end $$;
revoke all on function public.haail_cashier_edit_snapshot(text) from public,anon,authenticated;
revoke all on function public.haail_cashier_update_match(text,text,bigint,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function public.haail_cashier_edit_snapshot(text) to authenticated;
grant execute on function public.haail_cashier_update_match(text,text,bigint,bigint,bigint,bigint) to authenticated;

CREATE OR REPLACE FUNCTION public.haail_cashier_month_review(review_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare caller uuid := auth.uid(); month_key text; result jsonb;
begin
 if caller is null or not coalesce(public.haail_cashier_access(),false) then raise exception 'غير مخوّل بمراجعة المطابقة' using errcode='42501'; end if;
 if review_month is null or review_month not between date '0001-01-01' and date '9999-12-01' or extract(day from review_month)<>1 then raise exception 'الشهر غير صحيح' using errcode='22023'; end if;
 month_key:=to_char(review_month,'YYYY-MM');
 with entries as materialized (
 select e from public.haail_state s
 cross join lateral jsonb_array_elements(s.data->'entries') as item(e)
 where s.id=1 and e->>'type'='income' and left(e->>'date',7)=month_key
 and nullif(e->>'cashierMatchId','') is not null
), own_matches as (
 select distinct on(e->>'cashierMatchId') e->>'cashierMatchId' match_id, e->'cashierMatch' m
 from entries where e#>>'{cashierMatch,recordedBy}'=caller::text
 and e#>>'{cashierMatch,id}'=e->>'cashierMatchId'
 and e#>>'{cashierMatch,date}'=e->>'date' order by e->>'cashierMatchId'
), summaries as (
 select o.match_id,o.m,coalesce(sum((e->>'amount')::numeric) filter(where e->>'method'='نقدي'),0) cash,
 coalesce(sum((e->>'amount')::numeric) filter(where e->>'method'='ماستر كارد'),0) master
 from own_matches o join entries on e->>'cashierMatchId'=o.match_id and e->>'date'=o.m->>'date'
 group by o.match_id,o.m
)
select coalesce(jsonb_agg(jsonb_build_object(
 'matchId',match_id,'date',m->>'date','cashier',m->>'cashier','shift',m->>'shift',
 'gross',(m->>'total')::numeric,'opening',coalesce((m->>'opening')::numeric,0),
 'workerInvoices',coalesce((m->>'workerInvoices')::numeric,0),
 'cash',cash,'master',master,'savedMaster',(m->>'master')::numeric
) order by m->>'date',m->>'shift',m->>'cashier',match_id),'[]'::jsonb) into result from summaries;
 return result;
end $function$
;
