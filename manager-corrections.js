'use strict';
(() => {
  const admin = () => profile?.role === 'admin';
  const ledgerEntry = key => db.entries.find(e => e.id === key);
  const movement = (party, key) => db.parties.find(p => p.id === party)?.movements.find(m => m.id === key);
  const target = e => !e || e.dailyReturnDate ? null : e.cashierMatchId ? 'cashier' :
    e.type === 'expense' && e.fundId === 'daily_cash' ? 'daily' :
    e.fundId || e.receiptId ? null : 'entry';
  const encoded = (kind, key, party = '') => JSON.stringify([kind, key, party]);
  function decorate(html, selector, read) {
    if (!admin()) return html;
    const host = document.createElement('div');
    host.innerHTML = html;
    for (const old of host.querySelectorAll(selector)) {
      const data = read(old.getAttribute('onclick') || '');
      if (!data) continue;
      const [kind, key, party] = data;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = kind === 'cashier' ? 'تعديل المطابقة' : 'تعديل';
      button.dataset.hillCorrect = encoded(kind, key, party);
      old.before(button);
    }
    return host.innerHTML;
  }
  const entryRows = entryTable;
  entryTable = function (rows, controls) {
    const html = entryRows.apply(this, arguments);
    return !controls ? html : decorate(html, 'button[onclick^="removeEntry("]', action => {
      const key = /^removeEntry\('([^']+)'\)$/.exec(action)?.[1];
      const e = rows.find(e => e.id === key);
      const kind = target(e);
      return kind ? [kind, kind === 'cashier' ? e.cashierMatchId : key] : null;
    });
  };
  const dailyRows = sharedRows;
  sharedRows = function () {
    return decorate(dailyRows.apply(this, arguments), 'button[onclick^="deleteDailyExpense("]', action => {
      try { const key = JSON.parse(action.slice('deleteDailyExpense('.length, -1)); return ['daily', key]; }
      catch (_) { return null; }
    });
  };
  const accountRows = parties;
  parties = function () {
    return decorate(accountRows.apply(this, arguments), 'button[onclick^="removeMovement("]', action => {
      const match = /^removeMovement\('([^']+)','([^']+)'\)$/.exec(action);
      return match ? ['movement', match[2], match[1]] : null;
    });
  };
  const showCashier = cashierPage;
  cashierPage = function () {
    const ret = showCashier.apply(this, arguments);
    if (admin()) {
      for (const old of app.querySelectorAll('button[onclick^="deleteCashierMatch("]')) {
        const key = /^deleteCashierMatch\('([^']+)'\)$/.exec(old.getAttribute('onclick') || '')?.[1];
        if (!key) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'تعديل';
        button.dataset.hillCorrect = encoded('cashier', key);
        old.before(button);
      }
    }
    return ret;
  };

  let writing = false;
  async function correct(kind, key, party, changes, expected, redraw) {
    if (!admin() || writing) return;
    writing = true;
    busy(true);
    let saved = false;
    try {
      await api('/rest/v1/rpc/haail_manager_correct', {
        target: kind, record_id: key, party_id: party || null, changes, expected
      });
      saved = true;
      await refreshAdmin();
      await redraw();
    } catch (e) {
      alert(saved ? 'حُفظ التصحيح. حدّث الصفحة لعرضه.' :
        'لم يتأكد التصحيح: ' + e.message + ' — حدّث السجل قبل التكرار.');
    } finally { writing = false; busy(false); }
  }
  deleteCashierMatch = function (key) {
    if (admin() && confirm('إلغاء المطابقة وحذف الإيرادين المرتبطين بها معاً؟ تبقى تفاصيلها في سجل الرقابة.'))
      return correct('cashier', key, '', null, revision, cashierPage);
  };
  removeEntry = function (key) {
    if (!admin()) return;
    const e = ledgerEntry(key), kind = target(e);
    if (kind === 'cashier') return deleteCashierMatch(e.cashierMatchId);
    if (!kind) return alert('هذا القيد مرتبط بسجل آخر؛ صحّحه من مصدره.');
    if (confirm('حذف القيد من الحسابات؟ تبقى تفاصيله في سجل الرقابة.'))
      return correct(kind, key, '', null, revision, render);
  };
  deleteDailyExpense = function (key) {
    if (admin() && confirm('حذف هذه الصرفية وإعادة احتساب العهدة؟ صورة الوصل الأصلية تبقى في سجل الوصولات.'))
      return correct('daily', key, '', null, revision, sharedDaily);
  };
  removeMovement = function (party, key) {
    if (!admin()) return;
    const m = movement(party, key);
    if (!m) return;
    if (m.receiptId) return alert('الحركة مرتبطة بفاتورة أصلية؛ الحذف غير متاح من هنا.');
    if (confirm('حذف هذه الحركة وإعادة احتساب رصيد الحساب؟'))
      return correct('movement', key, party, null, revision, render);
  };
  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-hill-correct]');
    if (!trigger || !admin() || writing) return;
    const [kind, key, party] = JSON.parse(trigger.dataset.hillCorrect);
    const row = kind === 'cashier' ? cashierGroups().find(x => x.id === key) :
      kind === 'movement' ? movement(party, key) : ledgerEntry(key);
    if (!row) return alert('القيد غير موجود؛ حدّث السجل.');
    const expected = revision;
    const dialog = document.createElement('dialog');
    dialog.dir = 'rtl';
    dialog.style.cssText = 'max-width:min(92vw,36rem);border:1px solid #dbe7e1;border-radius:14px';
    const form = document.createElement('form');
    form.className = 'panel';
    const title = document.createElement('h2');
    title.textContent = kind === 'cashier' ? 'تعديل مبالغ المطابقة' : 'تعديل القيد';
    form.append(title);
    function field(name, label, value, type, locked = false) {
      const l = document.createElement('label');
      l.textContent = label;
      const el = document.createElement('input');
      el.name = name; el.type = type; el.value = value ?? ''; el.readOnly = locked;
      el.required = name !== 'note';
      if (type === 'number') { el.min = name === 'amount' || name === 'total' ? '1' : '0'; el.step = '1'; }
      if (name === 'category') el.maxLength = 100;
      if (name === 'note') el.maxLength = 300;
      l.append(el); form.append(l);
    }
    field('date', 'التاريخ', row.date, 'date', kind === 'daily' || kind === 'cashier' || !!row.receiptId);
    if (kind === 'cashier') {
      field('total','الكلي',row.total,'number');
      field('master','الماستر',row.master || 0,'number');
      field('opening','دخول الكاشير',row.opening || 0,'number');
      field('workerInvoices','فواتير العمال',row.workerInvoices || 0,'number');
    } else {
      field('amount','المبلغ',row.amount,'number',kind === 'movement' && (!!row.receiptId || !!row.items));
      if (kind !== 'movement') {
        field('category','التصنيف',row.category,'text');
        if (kind === 'entry') {
          const l = document.createElement('label'), select = document.createElement('select');
          select.name = 'method'; l.textContent = 'طريقة الدفع';
          for (const m of new Set(['نقدي','ماستر كارد',row.method].filter(Boolean))) {
            const opt = document.createElement('option'); opt.value = opt.textContent = m; select.append(opt);
          }
          select.value = row.method; l.append(select); form.append(l);
        }
      }
      field('note','الملاحظات',row.note,'text');
    }
    const actions = document.createElement('div');
    actions.className = 'actions';
    const submit = document.createElement('button'), cancel = document.createElement('button');
    submit.type = 'submit'; submit.textContent = 'حفظ التصحيح';
    cancel.type = 'button'; cancel.textContent = 'إلغاء'; cancel.onclick = () => dialog.close();
    actions.append(submit,cancel); form.append(actions);
    form.onsubmit = async ev => {
      ev.preventDefault();
      if (!admin() || writing) return;
      const changes = Object.fromEntries(new FormData(form));
      if (kind === 'daily') changes.method = row.method;
      const redraw = kind === 'cashier' ? cashierPage : kind === 'daily' && document.getElementById('dailyReportDate') ? sharedDaily : render;
      dialog.close();
      await correct(kind,key,party,changes,expected,redraw);
    };
    dialog.append(form); document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once:true });
    dialog.showModal();
  });
})();