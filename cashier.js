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
  app.innerHTML = `<section class="panel"><h2>مطابقة الكاشير</h2><p>الكلي − الماستر − دخول الكاشير − فواتير العمال = الصافي النقدي. الحفظ يرحّل الإيرادين معاً.</p><form id="cashierForm"><div><label>اسم الكاشير</label><input name="cashier" maxlength="100" required list="cashierNames"><datalist id="cashierNames">${[...new Set(rows.map(r=>r.cashier))].map(n=>`<option value="${esc(n)}">`).join('')}</datalist></div><div><label>التاريخ</label><input name="date" type="date" value="${today()}" required></div><div><label>الشفت / رقم الوجبة</label><input name="shift" value="1" maxlength="50" required></div><div><label>المبيعات الكلية (د.ع)</label><input name="total" type="number" min="1" step="1" required></div><div><label>الماستر (د.ع)</label><input name="master" type="number" min="0" step="1" value="0" required></div><div><label>فواتير العمال (د.ع)</label><input name="workerInvoices" type="number" min="0" step="1" value="0" required></div><div><label>دخول الكاشير (د.ع)</label><input name="opening" type="number" min="0" step="1" value="0" required></div><div><label>الصافي النقدي</label><output id="cashierNet" style="display:block;padding:11px;font-weight:bold">—</output></div><button type="submit">حفظ وترحيل المطابقة</button></form><p id="cashierStatus" role="status"></p></section>${isAdmin ? `<section class="panel"><h2>المطابقات المستقلة</h2><div class="scroll"><table><thead><tr><th>التاريخ</th><th>الكاشير</th><th>الشفت</th><th>الكلي</th><th>دخول الكاشير</th><th>فواتير العمال</th><th>صافي النقدي</th><th>ماستر</th><th>إجراء</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${datefmt(r.date)}</td><td>${esc(r.cashier)}</td><td>${esc(r.shift)}</td><td>${fmt(r.total)}</td><td>${fmt(r.opening||0)}</td><td>${fmt(r.workerInvoices||0)}</td><td>${fmt(r.total-r.master-(r.opening||0)-(r.workerInvoices||0))}</td><td>${fmt(r.master)}</td><td><button class="danger" onclick="deleteCashierMatch('${esc(r.id)}')">إلغاء المطابقة</button></td></tr>`).join('')||'<tr><td colspan="9">لا توجد مطابقات</td></tr>'}</tbody></table></div><p class="notice">كل كاشير مستقل. عند وجود أكثر من وجبة لنفس الكاشير في اليوم، استخدم رقم شفت مختلفاً. لا تسجّل هذه المبيعات مرة ثانية يدوياً بالإيرادات. الإلغاء يحذف إيرادي المطابقة معاً.</p></section>` : ''}`;
  const form=document.getElementById('cashierForm');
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
        status.textContent='تم حفظ المطابقة وترحيل الإيراد ✅';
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
    <p class="muted">للاطلاع فقط. الجدول يعرض المطابقات التي سجّلتها من هذا الحساب، وكل شفت بسطر مستقل.</p>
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
  let selected = hillReviewMonthNow(), state = new Map(), run = 0;
  month.value = selected;
  function drawDay(body, day, result) {
    const dateCell = `<th scope="row"><bdi>${esc(datefmt(day))}</bdi></th>`;
    if (!result || result.failed || !result.rows.length) {
      const label = !result ? 'جارٍ التحقق…' : result.failed ? 'تعذّر التحقق' : 'ماكو مطابقة';
      body.innerHTML = `<tr>${dateCell}<td colspan="5">${label}</td></tr>`;
      return;
    }
    body.innerHTML = result.rows.map(row => `<tr>${dateCell}<td>${esc(row.cashier)}</td><td>${esc(row.shift)}</td><td>${fmt(row.cash)}</td><td>${fmt(row.master)}</td><td>${fmt(Number(row.cash) + Number(row.master))}</td></tr>`).join('');
  }
  async function review(onlyDay) {
    const request = ++run;
    const days = hillReviewMonthDays(selected);
    const valid = () => request === run && box.isConnected;
    // An interrupted monthly load must finish checking outstanding days too.
    const pending = days;
    state = new Map();
    for (const day of pending) state.delete(day);
    list.innerHTML = `<table aria-label="مطابقاتي حسب أيام الشهر"><thead><tr><th scope="col">التاريخ</th><th scope="col">الكاشير</th><th scope="col">الشفت</th><th scope="col">نقدي</th><th scope="col">ماستر</th><th scope="col">الإيراد المرحّل</th></tr></thead>
      ${days.map(day => `<tbody data-review-day="${day}"></tbody>`).join('')}</table>`;
    const bodies = new Map([...list.querySelectorAll('[data-review-day]')].map(body => [body.dataset.reviewDay,body]));
    for (const day of days) drawDay(bodies.get(day),day,state.get(day));
    refresh.disabled = true;
    totals.textContent = '';
    status.textContent = 'جارٍ تحميل مطابقات الشهر…';
    let next = 0;
    async function worker() {
      while (valid() && next < pending.length) {
        const day = pending[next++];
        let result;
        try {
          const rows = await api('/rest/v1/rpc/haail_cashier_revenue_review', {review_date: day});
          if (!Array.isArray(rows) || rows.some(row => !row || row.date !== day)) throw Error('الرد غير متوقع');
          result = {rows};
        } catch (_) {
          result = {failed: true};
        }
        if (!valid()) return;
        state.set(day,result);
        drawDay(bodies.get(day),day,result);
      }
    }
    await Promise.all(Array.from({length: Math.min(5,pending.length)},worker));
    if (!valid()) return;
    const results = [...state.values()];
    const count = results.reduce((sum,result) => sum + (result.rows?.length || 0),0);
    const failed = results.filter(result => result.failed).length;
    status.textContent = 'عدد المطابقات المحفوظة: ' + count +
      (failed ? ' | تعذّر التحقق من ' + failed + ' يوم. اضغط تحديث الجدول للمحاولة من جديد.' : '');
    const total = results.flatMap(result => result.rows || []).reduce((sum,row) => ({
      cash: sum.cash + Number(row.cash), master: sum.master + Number(row.master)
    }),{cash:0,master:0});
    if (failed) { totals.textContent = 'الإجمالي غير متاح حتى يكتمل تحميل جميع الأيام. اضغط تحديث الجدول.'; refresh.disabled = false; return; }
    totals.textContent = 'مجموع الشهر: نقدي ' +
      fmt(total.cash) + ' | ماستر ' + fmt(total.master) + ' | الكلي ' + fmt(total.cash+total.master);
    refresh.disabled = false;
  }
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
    const same = selected === savedMonth;
    selected = month.value = savedMonth;
    void review(same ? savedDate : null);
  };
}
