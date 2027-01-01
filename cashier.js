'use strict';
// Uses the existing revision-checked state transaction: both revenues commit together.
const renderBeforeCashier = render;
render = function() {
  renderBeforeCashier();
  if (profile?.role === 'admin') ensureHillCashierNav();
};
function ensureHillCashierNav(allowed = true) {
  const buttons = [...nav.querySelectorAll('button')].filter(b =>
    b.hasAttribute('data-hill-cashier') || b.textContent.trim() === 'مطابقة الكاشير' ||
    b.getAttribute('onclick')?.trim() === 'cashierPage()');
  if (!allowed) { buttons.forEach(button => button.remove()); return; }
  let button = buttons.shift();
  buttons.forEach(extra => extra.remove());
  if (!button) {
    button = document.createElement('button');
    nav.prepend(button);
  }
  button.type = 'button';
  button.setAttribute('data-hill-cashier','');
  button.removeAttribute('onclick');
  button.textContent = 'مطابقة الكاشير';
  button.onclick = () => cashierPage();
}
function cashierGroups() {
  return db.entries.filter(e=>e.cashierMatch).map(e=>e.cashierMatch);
}
function cashierPage() {
  const isAdmin = profile?.role === 'admin';
  if (!isAdmin && profile?.role !== 'cashier' && !hillPermissions?.cashier) return;
  ensureHillCashierNav();
  clearInterval(dailyPoll);
  const rows = isAdmin ? cashierGroups().sort((a,b)=>b.date.localeCompare(a.date)) : [];
  app.innerHTML = `<section class="panel"><h2>مطابقة الكاشير</h2><p>الكلي − الماستر − دخول الكاشير − فواتير العمال = الصافي النقدي. الحفظ يرحّل الإيرادين معاً.</p><form id="cashierForm"><div><label>اسم الكاشير</label><input name="cashier" maxlength="100" required list="cashierNames"><datalist id="cashierNames">${[...new Set(rows.map(r=>r.cashier))].map(n=>`<option value="${esc(n)}">`).join('')}</datalist></div><div><label>التاريخ</label><input name="date" type="date" value="${haailToday()}" required></div><div><label>الشفت / رقم الوجبة</label><input name="shift" value="1" maxlength="50" required></div><div><label>المبيعات الكلية (د.ع)</label><input name="total" type="number" min="1" step="1" required></div><div><label>الماستر (د.ع)</label><input name="master" type="number" min="0" step="1" value="0" required></div><div><label>فواتير العمال (د.ع)</label><input name="workerInvoices" type="number" min="0" step="1" value="0" required></div><div><label>دخول الكاشير (د.ع)</label><input name="opening" type="number" min="0" step="1" value="0" required></div><div><label>الصافي النقدي</label><output id="cashierNet" style="display:block;padding:11px;font-weight:bold">—</output></div><button type="submit">حفظ وترحيل المطابقة</button></form><p id="cashierStatus" role="status"></p></section>${isAdmin ? `<section class="panel"><h2>المطابقات المستقلة</h2><div class="scroll"><table><thead><tr><th>التاريخ</th><th>الكاشير</th><th>الشفت</th><th>الكلي</th><th>دخول الكاشير</th><th>فواتير العمال</th><th>صافي النقدي</th><th>ماستر</th><th>إجراء</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${datefmt(r.date)}</td><td>${esc(r.cashier)}</td><td>${esc(r.shift)}</td><td>${fmt(r.total)}</td><td>${fmt(r.opening||0)}</td><td>${fmt(r.workerInvoices||0)}</td><td>${fmt(r.total-r.master-(r.opening||0)-(r.workerInvoices||0))}</td><td>${fmt(r.master)}</td><td><button type="button" data-hill-edit="${esc(r.id)}">تعديل المبالغ</button> <button class="danger" onclick="deleteCashierMatch('${esc(r.id)}')">إلغاء المطابقة</button></td></tr>`).join('')||'<tr><td colspan="9">لا توجد مطابقات</td></tr>'}</tbody></table></div><p class="notice">كل كاشير مستقل. عند وجود أكثر من وجبة لنفس الكاشير في اليوم، استخدم رقم شفت مختلفاً. لا تسجّل هذه المبيعات مرة ثانية يدوياً بالإيرادات. الإلغاء يحذف إيرادي المطابقة معاً.</p></section>` : ''}`;
  const form=document.getElementById('cashierForm');
  if(isAdmin)app.querySelectorAll('[data-hill-edit]').forEach(button=>button.onclick=()=>openHillCashierEdit(button.dataset.hillEdit,async()=>{await refreshAdmin();cashierPage();document.getElementById('cashierStatus').textContent='تم حفظ التعديل وترحيل الفرق ✅';}));
  form.oninput=()=>{const t=Number(form.elements.total.value),m=Number(form.elements.master.value),o=Number(form.elements.opening.value),w=Number(form.elements.workerInvoices.value);document.getElementById('cashierNet').textContent=Number.isSafeInteger(t)&&Number.isSafeInteger(m)&&Number.isSafeInteger(o)&&o>=0&&m>=0&&Number.isSafeInteger(w)&&w>=0&&t-m-o>=w?fmt(t-m-o-w):'تحقق من المبالغ';};
  mountMasterReceipts(form);
  mountMasterReceipts(form,"workerInvoices","فواتير العمال");
  const updateReview = isAdmin ? null : mountCashierRevenueReview(form);
  form.onsubmit=async ev=>{
    ev.preventDefault();
    const f=new FormData(form),cashier=String(f.get('cashier')).trim().replace(/\s+/g,' '),shift=String(f.get('shift')).trim(),date=f.get('date'),total=Number(f.get('total')),master=Number(f.get('master')),opening=Number(f.get('opening')),workerInvoices=Number(f.get('workerInvoices'));
    if(!cashier||!shift||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isSafeInteger(total)||total<=0||!Number.isSafeInteger(master)||master<0||master>total||!Number.isSafeInteger(opening)||opening<0||opening>total-master||!Number.isSafeInteger(workerInvoices)||workerInvoices<0||workerInvoices>total-master-opening)return alert('تحقق من الاسم والتاريخ والمبالغ؛ مجموع الماستر ودخول الكاشير وفواتير العمال لا يتجاوز الكلي');
    if(total-opening-workerInvoices===0)return alert('الصافي والماستر صفر؛ لا يوجد إيراد لترحيله');
    const status=document.getElementById('cashierStatus');
    if(form.dataset.sending==='yes')return;
    form.dataset.sending='yes';
    busy(true);
    try {
      if (!isAdmin) {
        await api(workerInvoices ? '/rest/v1/rpc/haail_cashier_submit_invoices' : '/rest/v1/rpc/haail_cashier_submit', {cashier,shift,match_date:date,total,master,opening,...(workerInvoices?{worker_invoices:workerInvoices}:{})});
        form.reset();
        form.oninput();
        status.textContent='تم حفظ مطابقة '+datefmt(date)+' — شفت '+shift+' ✅ | الكلي '+fmt(total)+' | دخول الكاشير '+fmt(opening)+' | فواتير العمال '+fmt(workerInvoices)+' | صافي النقدي '+fmt(total-master-opening-workerInvoices)+' | ماستر '+fmt(master);
        updateReview(date);
        return;
      }
      await refreshAdmin();
      if(cashierGroups().some(r=>r.date===date&&String(r.cashier).trim().replace(/\s+/g,' ').toLocaleLowerCase()===cashier.toLocaleLowerCase()&&String(r.shift).trim()===shift))throw Error('هذه المطابقة مرحّلة سابقاً لنفس الكاشير والتاريخ والشفت');
      const match={id:id(),cashier,shift,date,total,master,opening,workerInvoices}, next=structuredClone(db),created=Date.now();
      const newRows=[{amount:total-master-opening-workerInvoices,method:'نقدي'},{amount:master,method:'ماستر كارد'}].filter(e=>e.amount>0).map(e=>({...e,id:id(),type:'income',created,date,category:'مبيعات الكاشير',note:'مطابقة '+cashier+' — شفت '+shift+' — دخول الكاشير '+opening+' — فواتير العمال '+workerInvoices,cashierMatchId:match.id}));
      newRows[0].cashierMatch=match;
      next.entries.push(...newRows);
      const newRevision=await api('/rest/v1/rpc/haail_save',{body:next,expected:revision});
      db=next;committed=structuredClone(next);revision=newRevision;
      cashierPage();document.getElementById('cashierStatus').textContent='تم حفظ المطابقة وترحيل النقدي والماستر ✅';
    } catch(error) {
      // Refresh after ambiguous responses: a committed match will block a retry.
      if(isAdmin){try{await refreshAdmin();}catch(_){}}
      else updateReview(date);
      status.textContent='لم يتم تأكيد الحفظ: '+error.message+' — عند إعادة المحاولة يتم فحص التكرار أولاً.';
    } finally {delete form.dataset.sending;busy(false);}
  };
}
async function deleteCashierMatch(matchId) {
  if(profile?.role!=='admin'||!confirm('إلغاء المطابقة وحذف الإيراد النقدي وإيراد الماستر المرتبطين بها؟'))return;
  busy(true);
  try {
    await refreshAdmin();
    if(!cashierGroups().some(r=>r.id===matchId))throw Error('المطابقة غير موجودة؛ حدّث السجل');
    const next=structuredClone(db);next.entries=next.entries.filter(e=>e.cashierMatchId!==matchId);
    const newRevision=await api('/rest/v1/rpc/haail_save',{body:next,expected:revision});
    db=next;committed=structuredClone(next);revision=newRevision;cashierPage();
  }catch(e){alert('لم يتم تأكيد الإلغاء: '+e.message);try{await refreshAdmin();cashierPage();}catch(_){}}finally{busy(false);}
}
const removeEntryBeforeCashier=removeEntry;
removeEntry=function(key){const e=db.entries.find(e=>e.id===key);if(e?.cashierMatchId)return deleteCashierMatch(e.cashierMatchId);return removeEntryBeforeCashier(key);};

const ledgerBeforeSimpleMatch=ledger;
ledger=function(type){return (type==='income'?'<section class="panel"><button onclick="cashierPage()">مطابقة الكاشير</button></section>':'')+ledgerBeforeSimpleMatch(type);};


function parseMasterReceipt(value){
 const text=String(value).trim().replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/[۰-۹]/g,c=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(c));
 if(!/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)$/.test(text))throw Error('أدخل مبلغ الوصل رقماً صحيحاً، مثل 15,000');
 const amount=Number(text.replace(/[,٬]/g,''));
 if(!Number.isSafeInteger(amount)||amount<=0)throw Error('مبلغ الوصل يجب أن يكون أكبر من صفر');
 return amount;
}
function mountMasterReceipts(form,field="master",title="وصولات الماستر"){
 const master=form.elements[field];
 const box=document.createElement('div');box.style.gridColumn='1 / -1';
 box.innerHTML=`<details><summary>جمع ${title}</summary><p>أضف مبلغ كل وصل؛ المجموع ينتقل تلقائياً إلى خانة ${field === "master" ? "الماستر" : "فواتير العمال"}. الحفظ يتم بزر حفظ وترحيل المطابقة.</p><label>مبلغ الوصل<input data-receipt-amount type="text" inputmode="numeric" autocomplete="off" placeholder="مثال: 15,000" dir="ltr"></label><button type="button" data-add-receipt>إضافة الوصل</button><ol data-receipt-list></ol><p data-receipt-total></p><button type="button" class="light" data-clear-receipts>مسح قائمة الوصولات</button><p data-receipt-status role="status"></p></details>`;
 master.parentElement.insertAdjacentElement('afterend',box);
 const input=box.querySelector('[data-receipt-amount]'),list=box.querySelector('[data-receipt-list]'),summary=box.querySelector('[data-receipt-total]'),status=box.querySelector('[data-receipt-status]');
 let amounts=[];
 function draw(sync){
  list.replaceChildren();
  const total=amounts.reduce((a,b)=>a+b,0);
  amounts.forEach((amount,index)=>{
   const row=document.createElement('li');row.append(document.createTextNode(fmt(amount)+' '));
   const remove=document.createElement('button');remove.type='button';remove.className='danger';remove.textContent='حذف';
   remove.onclick=()=>{amounts.splice(index,1);draw(true);};row.append(remove);list.append(row);
  });
  summary.textContent='عدد الوصولات: '+amounts.length+' — المجموع: '+fmt(total);
  master.readOnly=amounts.length>0;
  if(sync){master.value=String(total);master.dispatchEvent(new Event('input',{bubbles:true}));}
 }
 function add(){
  try{
   const amount=parseMasterReceipt(input.value),total=amounts.reduce((a,b)=>a+b,0)+amount;
   if(!Number.isSafeInteger(total))throw Error('مجموع الوصولات أكبر من الحد المسموح');
   if(!amounts.length && Number(master.value)>0 && !confirm('استبدال المبلغ الحالي بمجموع القائمة؟'))return;
   amounts.push(amount);input.value='';input.setCustomValidity('');status.textContent='';draw(true);input.focus();
  }catch(e){status.textContent=e.message;}
 }
 box.querySelector('[data-add-receipt]').onclick=add;
 input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();add();}});
 // An unadded receipt must never silently disappear during final submission.
 input.addEventListener('input',()=>input.setCustomValidity(input.value.trim()?'اضغط إضافة الوصل أولاً':''));
 box.querySelector('[data-add-receipt]').addEventListener('click',()=>{if(!input.value)input.setCustomValidity('');});
 input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!input.value)input.setCustomValidity('');});
 box.querySelector('[data-clear-receipts]').onclick=()=>{
  if(!amounts.length)return;
  if(!confirm('مسح القائمة وتصفير المبلغ؟'))return;
  amounts=[];input.value='';input.setCustomValidity('');status.textContent='';draw(true);
 };
 form.addEventListener('reset',()=>{amounts=[];input.setCustomValidity('');status.textContent='';setTimeout(()=>{draw(false);form.dispatchEvent(new Event('input',{bubbles:true}));},0);});
 draw(false);
}

function hillReviewMonthNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit'}).formatToParts(new Date());
  return parts.find(p => p.type === 'year').value + '-' + parts.find(p => p.type === 'month').value;
}
function hillReviewMonthDays(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
  const [y,m] = month.split('-').map(Number);
  if (y < 1) return [];
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const length = [31,leap?29:28,31,30,31,30,31,31,30,31,30,31][m-1];
  return Array.from({length}, (_,i) => month + '-' + String(i+1).padStart(2,'0'));
}

function mountCashierRevenueReview(form) {
  const box = document.createElement('section');
  box.className = 'panel';
  box.innerHTML = `<h2>خلاصة مطابقة الكاشير</h2>
    <p class="muted">كل شفت من مطابقات حسابك بسطر مستقل. لتصحيح المبالغ اضغط تعديل من نفس المطابقة؛ لا تسجل مطابقة جديدة. المبيعات الكلية − دخول الكاشير − فواتير العمال = الإيراد المرحّل.</p>
    <div class="actions">
      <label>الشهر <input type="month" data-review-month min="0001-01" max="9999-12"></label>
      <button type="button" data-review-refresh>تحديث الجدول</button>
    </div>
    <p data-review-status role="status" aria-live="polite"></p>
    <p data-review-totals></p>
    <div data-review-rows class="scroll"></div>`;
  const entry = form.closest('.panel');
  const view = document.createElement('section');
  view.className = 'panel';
  view.innerHTML = `<div class="actions" role="group" aria-label="عرض مطابقة الكاشير">
    <button type="button" data-match-entry aria-pressed="true">تسجيل مطابقة</button>
    <button type="button" data-match-summary aria-pressed="false" class="light">خلاصة مطابقة الكاشير</button>
  </div>`;
  entry.before(view);
  entry.after(box);
  const entryButton = view.querySelector('[data-match-entry]');
  const summaryButton = view.querySelector('[data-match-summary]');
  function showSummary(show) {
    entry.hidden = show;
    box.hidden = !show;
    entryButton.classList.toggle('light',show);
    summaryButton.classList.toggle('light',!show);
    entryButton.setAttribute('aria-pressed',String(!show));
    summaryButton.setAttribute('aria-pressed',String(show));
  }
  entryButton.onclick = () => showSummary(false);
  summaryButton.onclick = () => { showSummary(true); void review(); };
  showSummary(false);
  const month = box.querySelector('[data-review-month]');
  const refresh = box.querySelector('[data-review-refresh]');
  const status = box.querySelector('[data-review-status]');
  const totals = box.querySelector('[data-review-totals]');
  const list = box.querySelector('[data-review-rows]');
  let selected = hillReviewMonthNow(), run = 0, lastGood = null;
  month.value = selected;
  const fields = ['gross','opening','workerInvoices','cash','master','savedMaster'];
  function validRow(row,days) {
    return row && days.includes(row.date) && typeof row.cashier === 'string' &&
      typeof row.shift === 'string' && fields.every(k=>row[k]!==null && row[k]!==undefined && Number.isSafeInteger(Number(row[k])) && Number(row[k])>=0);
  }
  function drawRows(days,rows) {
    const grouped = new Map(days.map(day=>[day,[]]));
    for (const row of rows) grouped.get(row.date).push(row);
    list.innerHTML = `<table aria-label="مطابقاتي حسب أيام الشهر"><thead><tr><th>التاريخ</th><th>الكاشير</th><th>الشفت</th><th>المبيعات الكلية</th><th>دخول الكاشير</th><th>فواتير العمال</th><th>صافي النقدي</th><th>ماستر</th><th>الإيراد المرحّل</th><th>التحقق</th><th>تعديل</th></tr></thead><tbody>` +
      days.map(day=>{
        const dayCell='<th scope="row"><bdi>'+esc(datefmt(day))+'</bdi></th>';
        const matches=grouped.get(day);
        if(!matches.length)return '<tr>'+dayCell+'<td colspan="10">ماكو مطابقة</td></tr>';
        return matches.map(row=>{
          const matchOk=Number(row.gross)===Number(row.opening)+Number(row.workerInvoices)+Number(row.cash)+Number(row.master) && Number(row.master)===Number(row.savedMaster);
          return '<tr>'+dayCell+'<td>'+esc(row.cashier)+'</td><td>'+esc(row.shift)+'</td>'+
          ['gross','opening','workerInvoices','cash','master'].map(k=>'<td>'+fmt(row[k])+'</td>').join('')+
          '<td>'+fmt(Number(row.cash)+Number(row.master))+'</td><td>'+(matchOk?'مطابق':'فرق يحتاج مراجعة المدير')+'</td><td>'+(matchOk&&row.matchId?'<button type="button" data-hill-edit="'+esc(row.matchId)+'">تعديل المبالغ</button>':'—')+'</td></tr>';
        }).join('');
      }).join('')+'</tbody></table>';
    const total=rows.reduce((sum,row)=>{for(const k of fields)sum[k]+=Number(row[k]);return sum;},Object.fromEntries(fields.map(k=>[k,0])));
    totals.textContent='مجموع الشهر: المبيعات الكلية '+fmt(total.gross)+' | دخول الكاشير '+fmt(total.opening)+' | فواتير العمال '+fmt(total.workerInvoices)+' | صافي نقدي '+fmt(total.cash)+' | ماستر '+fmt(total.master)+' | الإيراد المرحّل '+fmt(total.cash+total.master);
  }
  async function review() {
    const request=++run, requestedMonth=selected, days=hillReviewMonthDays(requestedMonth);
    const valid=()=>request===run && box.isConnected;
    refresh.disabled=true;
    if(lastGood?.month!==requestedMonth){list.innerHTML='';totals.textContent='';}
    status.textContent='جارٍ التحقق من مطابقات الشهر…';
    try {
      const rows=await api('/rest/v1/rpc/haail_cashier_month_review',{review_month:requestedMonth+'-01'});
      if(!Array.isArray(rows)||rows.some(row=>!validRow(row,days)))throw Error('الرد غير متوقع');
      if(!valid())return;
      drawRows(days,rows);
      lastGood={month:requestedMonth,rows};
      status.textContent='عدد المطابقات المحفوظة: '+rows.length+' | تم التحقق من الشهر بالكامل';
    } catch(e) {
      if(!valid())return;
      if(lastGood?.month===requestedMonth){
        drawRows(days,lastGood.rows);
        status.textContent='تعذّر التحديث؛ المعروض آخر جدول مؤكد لهذا الشهر وليس بالضرورة محدثاً.';
      }else{
        list.innerHTML='';totals.textContent='';
        status.textContent='تعذّر تحميل الشهر؛ لم يتم تأكيد أي مبلغ. اضغط تحديث الجدول.';
      }
    } finally {if(valid())refresh.disabled=false;}
  }
  list.addEventListener('click',e=>{const button=e.target.closest('[data-hill-edit]');if(!button)return;openHillCashierEdit(button.dataset.hillEdit,()=>review());});
  refresh.onclick = () => void review();
  month.onchange = () => {
    if (!hillReviewMonthDays(month.value).length) { month.value = selected; return; }
    if (month.value === selected) return;
    selected = month.value;
    void review();
  };
  const refreshVisible = () => { if (box.isConnected && !box.hidden && document.visibilityState === 'visible') void review(); };
  document.addEventListener('visibilitychange', refreshVisible);
  const timer = setInterval(() => { if (!box.isConnected) { clearInterval(timer); document.removeEventListener('visibilitychange', refreshVisible); return; } if (!refresh.disabled) refreshVisible(); }, 60000);
  void review();
  return (savedDate) => {
    const savedMonth = String(savedDate).slice(0,7);
    if (!hillReviewMonthDays(savedMonth).includes(savedDate)) return;
    selected = month.value = savedMonth;
    void review();
  };
}


let hillEditDialog=null;
async function openHillCashierEdit(matchId,onSaved){
 if(hillEditDialog||!matchId)return;
 const dialog=document.createElement('dialog');hillEditDialog=dialog;
 dialog.style.cssText='width:min(510px,94vw);max-height:90dvh;border:0;border-radius:15px;padding:16px;color:#203134;overflow:auto';
 dialog.setAttribute('aria-label','تعديل مطابقة الكاشير');
 dialog.innerHTML='<h2>تعديل مبالغ المطابقة</h2><p role="status">جارٍ فتح المطابقة المحفوظة…</p><button type="button" data-edit-close>إغلاق</button>';
 document.body.append(dialog);dialog.showModal();
 let saving=false;const close=()=>{if(saving)return;dialog.close();dialog.remove();hillEditDialog=null;};
 dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
 dialog.querySelector('[data-edit-close]').onclick=close;
 try{
  const m=await api('/rest/v1/rpc/haail_cashier_edit_snapshot',{target_id:matchId});
  if(!dialog.isConnected)return;
  if(!m||m.id!==matchId||typeof m.version!=='string'||!['total','master','opening','workerInvoices'].every(k=>Number.isSafeInteger(Number(m[k]))&&Number(m[k])>=0))throw Error('تعذّر فتح المطابقة الصحيحة');
  dialog.innerHTML='<h2>تعديل مبالغ المطابقة</h2><p><strong>'+esc(m.cashier)+'</strong> · '+esc(datefmt(m.date))+' · شفت '+esc(m.shift)+'</p><p class="muted">تبقى نفس المطابقة والتاريخ والشفت. يُصحّح النقد والماستر المرتبطان بها دون تسجيل إيراد جديد مكرر.</p><form style="display:grid;gap:8px"><label>المبيعات الكلية<input name="total" type="number" min="1" step="1" required value="'+m.total+'"></label><label>الماستر<input name="master" type="number" min="0" step="1" required value="'+m.master+'"></label><label>دخول الكاشير<input name="opening" type="number" min="0" step="1" required value="'+m.opening+'"></label><label>فواتير العمال<input name="workerInvoices" type="number" min="0" step="1" required value="'+m.workerInvoices+'"></label><div><strong>الصافي النقدي بعد التعديل:</strong> <output data-edit-net></output></div><p role="status" data-edit-status></p><button type="submit">حفظ التعديل</button><button type="button" class="light" data-edit-close>إلغاء</button></form>';
  const form=dialog.querySelector('form'),net=dialog.querySelector('[data-edit-net]'),status=dialog.querySelector('[data-edit-status]'),submit=form.querySelector('[type=submit]'),cancel=dialog.querySelector('[data-edit-close]');
  const values=()=>Object.fromEntries(['total','master','opening','workerInvoices'].map(k=>[k,form.elements[k].value===''?NaN:Number(form.elements[k].value)]));
  function valid(v){return Object.values(v).every(n=>Number.isSafeInteger(n)&&n>=0)&&v.total>0&&v.master+v.opening+v.workerInvoices<=v.total&&v.total>v.opening+v.workerInvoices;}
  function showNet(){const v=values();net.textContent=valid(v)?fmt(v.total-v.master-v.opening-v.workerInvoices):'تحقق من المبالغ';}
  form.oninput=showNet;showNet();cancel.onclick=close;
  form.onsubmit=async event=>{
   event.preventDefault();if(saving)return;
   const v=values();
   if(!valid(v)){status.textContent='تحقق من المبالغ، الماستر ودخول الكاشير وفواتير العمال لا تتجاوز الكلي.';return;}
   if(!confirm('تأكيد تعديل نفس المطابقة؟ الصافي النقدي الجديد '+fmt(v.total-v.master-v.opening-v.workerInvoices)+' والماستر '+fmt(v.master)))return;
   saving=true;submit.disabled=cancel.disabled=true;status.textContent='جارٍ حفظ التعديل…';
   try{
    const result=await api('/rest/v1/rpc/haail_cashier_update_match',{target_id:matchId,expected_version:m.version,total:v.total,master:v.master,opening:v.opening,worker_invoices:v.workerInvoices});
    if(!result||result.id!==matchId)throw Error('تعذّر تأكيد الرد');
    status.textContent='تم حفظ التعديل بنجاح ✅';
    try{await onSaved?.(m.date);}catch(_){status.textContent='تم حفظ التعديل، لكن تعذّر تحديث الجدول. حدّث الصفحة.';}
    submit.hidden=true;cancel.textContent='إغلاق';cancel.disabled=false;
   }catch(error){status.textContent='تعذّر تأكيد التعديل: '+error.message+' — راجع السجل قبل تكرار العملية.';submit.disabled=cancel.disabled=false;}
   finally{saving=false;}
  };
 }catch(e){if(dialog.isConnected){dialog.querySelector('[role=status]').textContent=e.message||'تعذّر فتح المطابقة.';}}
}
