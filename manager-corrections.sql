-- Manager corrections: preserves identities, limits writes to one source operation.
create or replace function public.haail_manager_correct(
 target text, record_id text, party_id text, changes jsonb, expected bigint
) returns bigint language plpgsql security definer set search_path='' as $$
declare
 st jsonb; rev bigint; actor_name text; before_row jsonb; after_row jsonb;
 rows jsonb; idx int; member_idx int; members jsonb; bal numeric; qty bigint;
 d text; label text; memo text; method text; receipt text; source_kind text;
 match jsonb; original jsonb; row_data jsonb; new_rows jsonb := '[]'::jsonb;
 grand bigint; master bigint; opening bigint; workers bigint; cash bigint;
begin
 select u.name into actor_name from public.haail_users u
 where u.user_id=auth.uid() and u.role='admin';
 if not found then raise exception 'غير مخوّل' using errcode='42501'; end if;
 select data,revision into st,rev from public.haail_state where id=1 for update;
 if rev is distinct from expected then raise exception 'السجل تغيّر. حدّثه ثم أعد المحاولة'; end if;
 if changes is not null and jsonb_typeof(changes)<>'object' then raise exception 'بيانات التعديل غير صالحة'; end if;
 if changes is not null and target<>'cashier' then
  qty := (changes->>'amount')::bigint;
  d := changes->>'date'; label := btrim(changes->>'category'); memo := coalesce(changes->>'note','');
  method := changes->>'method';
  if qty is null or qty<1 or qty>9007199254740991 or d is null or d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or d::date::text<>d or length(memo)>300 then raise exception 'تحقق من المبلغ والتاريخ والملاحظات'; end if;
 end if;
 if target in ('entry','daily') then
  rows := st->'entries';
  select j into strict before_row from jsonb_array_elements(rows) j where j->>'id'=record_id;
  if before_row ? 'cashierMatchId' or before_row ? 'cashierMatch' or before_row ? 'dailyReturnDate'
   or before_row->>'type' not in ('income','expense') then raise exception 'صحّح القيد من مصدره'; end if;
  if target='daily' then
   if before_row->>'fundId' is distinct from 'daily_cash' or before_row->>'type' is distinct from 'expense'
    or (changes is not null and (d is distinct from before_row->>'date' or method is distinct from before_row->>'method'))
    then raise exception 'صحّح صرفية العهدة دون تغيير يومها أو طريقة دفعها'; end if;
  elsif before_row ? 'fundId' or before_row ? 'receiptId' then raise exception 'صحّح القيد من مصدره';
  end if;
  if changes is not null then
   if label is null or label='' or length(label)>100 or method is null or
    (method not in ('نقدي','ماستر كارد') and method is distinct from before_row->>'method')
    then raise exception 'تحقق من التصنيف وطريقة الدفع'; end if;
   after_row := before_row || jsonb_build_object('amount',qty,'date',d,'category',label,'note',memo,'method',method);
  end if;
  receipt := before_row->>'receiptId';
  if receipt is not null and changes is not null then
   update public.haail_daily_receipts r set amount=qty,item=label,details=memo
    where r.id::text=receipt and r.payment_kind='cash' and r.receipt_date=d::date;
   if not found then raise exception 'تعذر مطابقة سجل الوصل؛ لم يتغير القيد'; end if;
  end if;
  select coalesce(jsonb_agg(case when j->>'id'=record_id then after_row else j end order by n),'[]'::jsonb)
   into rows from jsonb_array_elements(rows) with ordinality x(j,n)
   where after_row is not null or j->>'id' is distinct from record_id;
  st := jsonb_set(st,'{entries}',rows);
  if target='daily' then st := public.haail_daily_reconcile(st,(now() at time zone 'Asia/Baghdad')::date); end if;
 elsif target='movement' then
  select (n-1)::int,j->'movements' into strict idx,members
   from jsonb_array_elements(st->'parties') with ordinality x(j,n) where j->>'id'=party_id;
  select (n-1)::int,j into strict member_idx,before_row
   from jsonb_array_elements(members) with ordinality x(j,n) where j->>'id'=record_id;
  if before_row->>'kind' not in ('add','pay') then raise exception 'حركة غير معروفة'; end if;
  receipt := before_row->>'receiptId';
  if changes is not null then
   if (before_row ? 'items' and qty is distinct from (before_row->>'amount')::bigint)
    or (receipt is not null and (d is distinct from before_row->>'date'
      or qty is distinct from (before_row->>'amount')::bigint))
    then raise exception 'المبلغ المرتبط بتفاصيل الفاتورة أو الوصل لا يتغير من هنا'; end if;
   after_row := before_row || jsonb_build_object('amount',qty,'date',d,'note',memo);
  elsif receipt is not null then
   raise exception 'الحركة مرتبطة بفاتورة أصلية؛ الحذف غير متاح من هنا';
  end if;
  if after_row is not null then
   members := jsonb_set(members,array[member_idx::text],after_row);
  else members := members-member_idx; end if;
  select coalesce(sum(case when j->>'kind'='add' then 1 else -1 end*(j->>'amount')::numeric),0)
   into bal from jsonb_array_elements(members) j;
  if bal<0 then raise exception 'التصحيح يجعل الرصيد المستحق سالباً؛ راجع التسديدات المرتبطة'; end if;
  st := jsonb_set(st,array['parties',idx::text,'movements'],members);
 elsif target='cashier' then
  rows := st->'entries';
  select j->'cashierMatch',j into strict match,original
   from jsonb_array_elements(rows) j where j->>'cashierMatchId'=record_id and j ? 'cashierMatch';
  if match->>'id' is distinct from record_id then raise exception 'معرف المطابقة غير سليم'; end if;
  select jsonb_agg(j order by n) into before_row from jsonb_array_elements(rows) with ordinality x(j,n)
   where j->>'cashierMatchId'=record_id;
  if jsonb_array_length(before_row) not between 1 and 2 or exists(
   select 1 from jsonb_array_elements(before_row) j
   where j->>'type' is distinct from 'income' or j->>'date' is distinct from match->>'date'
   or j ? 'receiptId' or j ? 'fundId' or j->>'method' is null or j->>'method' not in ('نقدي','ماستر كارد')
  ) or (jsonb_array_length(before_row)=2 and before_row->0->>'method'=before_row->1->>'method')
   then raise exception 'المطابقة تحتوي قيوداً غير متوقعة؛ لم يتغير شيء'; end if;
  if changes is not null then
   grand := (changes->>'total')::bigint; master := (changes->>'master')::bigint;
   opening := (changes->>'opening')::bigint; workers := (changes->>'workerInvoices')::bigint;
   if grand is null or grand<1 or grand>9007199254740991 or master is null or opening is null or workers is null
    or master<0 or opening<0 or workers<0 or master::numeric+opening+workers>grand
    or grand-opening-workers<1 then raise exception 'تحقق من مبالغ المطابقة'; end if;
   cash := grand-master-opening-workers;
   match := match || jsonb_build_object('total',grand,'master',master,'opening',opening,'workerInvoices',workers);
   memo := format('مطابقة %s — شفت %s — دخول الكاشير %s — فواتير العمال %s',match->>'cashier',match->>'shift',opening,workers);
   foreach method in array array['نقدي','ماستر كارد'] loop
    qty := case when method='نقدي' then cash else master end;
    if qty=0 then continue; end if;
    select j into row_data from jsonb_array_elements(before_row) j where j->>'method'=method;
    row_data := (coalesce(row_data,original||jsonb_build_object('id',gen_random_uuid())) - 'cashierMatch')
      || jsonb_build_object('amount',qty,'method',method,'note',memo);
    if jsonb_array_length(new_rows)=0 then row_data := row_data||jsonb_build_object('cashierMatch',match); end if;
    new_rows := new_rows||jsonb_build_array(row_data);
   end loop;
   after_row := new_rows;
  end if;
  select coalesce(jsonb_agg(j order by n),'[]'::jsonb) into rows
   from jsonb_array_elements(rows) with ordinality x(j,n) where j->>'cashierMatchId' is distinct from record_id;
  st := jsonb_set(st,'{entries}',rows||new_rows);
 else raise exception 'نوع قيد غير مدعوم';
 end if;
 update public.haail_state set data=st,revision=revision+1 where id=1 returning revision into rev;
 source_kind := case when after_row is null then 'manager_delete' else 'manager_edit' end;
 insert into public.haail_audit(actor,actor_name,action,payload)
 values(auth.uid(),actor_name,source_kind,jsonb_build_object(
  'revision',rev,'target',target,'party_id',party_id,'record_id',record_id,
  'note',case when after_row is not null then after_row->>'note' else before_row->>'note' end,
  'amount',coalesce(after_row->'amount',before_row->'amount'),'before',before_row,'after',after_row));
 return rev;
exception when no_data_found then raise exception 'القيد غير موجود؛ حدّث السجل';
when too_many_rows then raise exception 'أكثر من حركة لها نفس الرقم؛ لا يمكن تعديلها هنا';
end $$;
revoke all on function public.haail_manager_correct(text,text,text,jsonb,bigint) from public,anon;
grant execute on function public.haail_manager_correct(text,text,text,jsonb,bigint) to authenticated;
notify pgrst,'reload schema';