/* Отправка уведомлений: SMS через Twilio / любой HTTP-шлюз, .
   Что включено — определяется переменными окружения Netlify. */
export async function sendAll(phones, text){
  const results = [];
  const provider = (process.env.SMS_PROVIDER || 'twilio').toLowerCase();

  for(const to of phones){
    try {
      if(provider === 'twilio'){
        const sid = process.env.TWILIO_SID, tok = process.env.TWILIO_TOKEN;
        if(!sid || !tok) throw new Error('нет TWILIO_SID / TWILIO_TOKEN');
        const body = new URLSearchParams({ To: to, Body: text });
        if(process.env.TWILIO_FROM) body.set('From', process.env.TWILIO_FROM);
        else if(process.env.TWILIO_MSG_SERVICE) body.set('MessagingServiceSid', process.env.TWILIO_MSG_SERVICE);
        else throw new Error('нет TWILIO_FROM');
        const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method:'POST',
          headers:{ Authorization:'Basic ' + Buffer.from(sid + ':' + tok).toString('base64') },
          body
        });
        if(!r.ok) throw new Error('Twilio ' + r.status + ': ' + (await r.text()).slice(0,200));
        results.push(to + ': ok');
      } else if(provider === 'textbee'){
        /* TextBee: SMS отправляется с вашего Android-телефона с установленным приложением textbee */
        const key = process.env.TEXTBEE_API_KEY;
        if(!key) throw new Error('нет TEXTBEE_API_KEY');
        const payload = { recipients: [to], message: text };
        if(process.env.TEXTBEE_DEVICE_ID) payload.deviceId = process.env.TEXTBEE_DEVICE_ID;
        const r = await fetch((process.env.TEXTBEE_BASE_URL || 'https://api.textbee.dev/api/v1') + '/gateway/send-sms', {
          method:'POST', headers:{ 'x-api-key': key, 'Content-Type':'application/json' }, body: JSON.stringify(payload)
        });
        if(!r.ok) throw new Error('TextBee ' + r.status + ': ' + (await r.text()).slice(0,200));
        results.push(to + ': ok');
      } else if(provider === 'nikita'){
        /* Nikita Mobile (WINGS Broker API): Basic-авторизация, номер без плюса, отправитель из NIKITA_ORIGINATOR */
        const login = process.env.NIKITA_LOGIN, pass = process.env.NIKITA_PASSWORD;
        if(!login || !pass) throw new Error('нет NIKITA_LOGIN / NIKITA_PASSWORD');
        const sms = { originator: process.env.NIKITA_ORIGINATOR || 'SOFT TRADE', content: { text } };
        if(process.env.NIKITA_TRANSLIT) sms.translit = process.env.NIKITA_TRANSLIT;
        const payload = { messages: [{
          recipient: String(to).replace(/\D/g, ''),
          priority: process.env.NIKITA_PRIORITY || '2',
          sms,
          'message-id': ('tp' + Date.now() + Math.floor(Math.random()*1000)).slice(0, 100)
        }] };
        const r = await fetch(process.env.NIKITA_URL || 'https://smssend.nikita.am/broker-api/send', {
          method:'POST',
          headers:{ 'Content-Type':'application/json; charset=utf-8', Authorization:'Basic ' + Buffer.from(login + ':' + pass).toString('base64') },
          body: JSON.stringify(payload)
        });
        const rt = await r.text();
        if(!r.ok) throw new Error('Nikita ' + r.status + ': ' + rt.slice(0,200));
        results.push(to + ': ok');
      } else if(provider === 'webhook'){
        /* универсальный шлюз местного оператора: POST JSON {to, text} на SMS_WEBHOOK_URL.
           Шаблон тела можно поменять через SMS_WEBHOOK_BODY, где {to} и {text} подставятся. */
        const url = process.env.SMS_WEBHOOK_URL;
        if(!url) throw new Error('нет SMS_WEBHOOK_URL');
        const tpl = process.env.SMS_WEBHOOK_BODY;
        const body = tpl
          ? tpl.replace('{to}', JSON.stringify(to).slice(1,-1)).replace('{text}', JSON.stringify(text).slice(1,-1))
          : JSON.stringify({ to, text });
        const headers = { 'Content-Type': process.env.SMS_WEBHOOK_CONTENT_TYPE || 'application/json' };
        if(process.env.SMS_WEBHOOK_AUTH) headers.Authorization = process.env.SMS_WEBHOOK_AUTH;
        const r = await fetch(url, { method:'POST', headers, body });
        if(!r.ok) throw new Error('webhook ' + r.status + ': ' + (await r.text()).slice(0,200));
        results.push(to + ': ok');
      } else if(provider === 'none'){
        results.push(to + ': SMS отключены (SMS_PROVIDER=none)');
      } else {
        throw new Error('неизвестный SMS_PROVIDER: ' + provider);
      }
    } catch(e){ results.push(to + ': ОШИБКА ' + e.message); }
  }

  return results;
}

const SB_URL = () => process.env.SUPABASE_URL || 'https://chwedslmzuekjjxsdlqv.supabase.co';
const SB_KEY = () => process.env.SUPABASE_KEY || 'sb_publishable_DomiPemi0w2qxjMiK7kvyQ_c-y20Eoc';
export async function sb(method, path, body){
  const r = await fetch(SB_URL() + '/rest/v1/' + path, {
    method,
    headers:{ apikey: SB_KEY(), Authorization:'Bearer ' + SB_KEY(), 'Content-Type':'application/json', Prefer:'return=representation' },
    body: body ? JSON.stringify(body) : undefined
  });
  const t = await r.text();
  if(!r.ok) throw new Error('Supabase ' + r.status + ': ' + t.slice(0,200));
  return t ? JSON.parse(t) : [];
}
export function normPhones(s){
  /* приводит номера к +374XXXXXXXX: понимает 093767123, 93767123, 37493767123, +374 93 767123, 0037493767123 */
  return String(s || '').split(/[,;]+/).map(x => x.replace(/[^\d+]/g,'')).filter(Boolean).map(x => {
    if(x.startsWith('+')) return x;
    if(x.startsWith('00')) return '+' + x.slice(2);
    if(x.startsWith('374')) return '+' + x;
    if(x.startsWith('0') && x.length === 9) return '+374' + x.slice(1);
    if(x.length === 8) return '+374' + x;
    return '+' + x;
  });
}

/* ---- функция ---- */
/* Раз в сутки в 09:00 (Ереван): SMS о скорой замене масла и о просрочке.
   Водителю — свою машину; руководителю — сводка. Каждый этап ("скоро", "просрочено") — один раз за цикл замены,
   просрочку повторяем раз в 7 дней, пока не отметят замену. */
export const config = { schedule: '0 5 * * *' };

async function sbAll(path){
  const out = []; let off = 0;
  for(;;){
    const sep = path.includes('?') ? '&' : '?';
    const rows = await sb('GET', path + sep + 'limit=1000&offset=' + off);
    out.push(...rows);
    if(rows.length < 1000) break;
    off += 1000;
  }
  return out;
}
const rnd = n => Math.round(n).toLocaleString('ru-RU');

export default async () => {
  const st = (await sb('GET', 'alert_settings?id=eq.1'))[0];
  if(!st || st.oil_enabled !== true){ console.log('напоминания о масле выключены'); return; }
  const remind = +st.oil_remind_km || 1000;
  const mgrPhones = st.notify_manager === false ? [] : normPhones(st.phones);
  const toDriver = st.notify_driver !== false;

  const cars = (await sbAll('cars?select=*')).filter(c => !c.hidden && c.oil_interval);
  if(!cars.length){ console.log('нет машин с интервалом замены'); return; }
  const anchors = cars.flatMap(c => [c.oil_last_date, c.odo_date]).filter(Boolean).sort();
  const minDate = anchors[0] || new Date(Date.now() - 60*86400000).toISOString().slice(0,10);
  const mil = await sbAll('mileage_days?select=unit_id,mdate,km&mdate=gte.' + minDate);
  const fuel = await sbAll('fuelings?select=unit_id,fdate,odo&odo=not.is.null&order=fdate.asc');
  const gpsAfter = (uid, date) => mil.filter(r => r.unit_id === uid && r.mdate > date).reduce((s,r) => s + +r.km, 0);

  /* водители и текущие назначения */
  const today = new Date(Date.now() + 4*3600*1000).toISOString().slice(0,10);
  let drivers = {}, asg = [];
  try {
    (await sbAll('drivers?select=*')).forEach(d => drivers[d.id] = d);
    asg = await sbAll('assignments?select=*&date_from=lte.' + today + '&order=date_from.desc');
  } catch(e){ console.error('водители недоступны:', e.message); }
  const driverOf = id => { const a = asg.find(x => x.unit_id === id && (!x.date_to || x.date_to >= today)); return a ? drivers[a.driver_id] : null; };

  const sent = await sbAll('oil_alerts?select=unit_id,kind,cycle,sent_at');
  const items = [];
  for(const c of cars){
    const facts = fuel.filter(r => r.unit_id === c.unit_id).map(r => ({ d:r.fdate, o:+r.odo }));
    if(c.odo_value != null && c.odo_date) facts.push({ d:c.odo_date, o:+c.odo_value });
    facts.sort((a,b) => a.d < b.d ? -1 : (a.d > b.d ? 1 : a.o - b.o));
    const lf = facts.length ? facts[facts.length-1] : null;
    let odoNow = null;
    if(c.is_manual) odoNow = lf ? lf.o : null; else odoNow = lf ? lf.o + gpsAfter(c.unit_id, lf.d) : null;
    let since = null;
    if(odoNow != null && c.oil_odo != null) since = odoNow - c.oil_odo;
    else if(!c.is_manual && c.oil_last_date) since = gpsAfter(c.unit_id, c.oil_last_date);
    if(since === null) continue;
    const left = c.oil_interval - since;
    const cycle = (c.oil_odo ?? '') + '|' + (c.oil_last_date ?? '');
    const mine = sent.filter(r => r.unit_id === c.unit_id && r.cycle === cycle);
    let kind = null;
    if(left <= 0){
      const lastOver = mine.filter(r => r.kind === 'overdue').map(r => r.sent_at).sort().pop();
      if(!lastOver || Date.now() - new Date(lastOver).getTime() > 7*86400000) kind = 'overdue';
    } else if(left <= remind && !mine.some(r => r.kind === 'soon')) kind = 'soon';
    if(kind) items.push({ c, left, kind, cycle, label: (c.plate ? c.plate + ' ' : '') + (c.name || c.unit_id), drv: toDriver ? driverOf(c.unit_id) : null });
  }
  if(!items.length){ console.log('масло: напоминаний нет'); return; }

  const results = {};
  for(const it of items){
    const res = [];
    const d = it.drv;
    if(toDriver && d && d.status !== 'уволен'){
      const ph = normPhones(d.phone);
      if(ph.length){
        const t = it.left > 0
          ? `Скоро замена масла: ${it.label} — осталось ~${rnd(it.left)} км. Сообщите руководителю.`
          : `Замена масла просрочена: ${it.label} на ${rnd(-it.left)} км. Срочно сообщите руководителю.`;
        (await sendAll(ph, t)).forEach(r => res.push('водитель ' + r));
      } else res.push('у водителя ' + d.name + ' нет телефона');
    } else if(toDriver){ res.push(d ? 'водитель уволен, SMS не отправлялась' : 'на машину не назначен водитель'); }
    results[it.c.unit_id] = res;
  }
  if(mgrPhones.length){
    const lines = items.sort((a,b) => a.left - b.left).map(it =>
      `${it.label}${it.drv ? ' (' + it.drv.name + ')' : ''}: ${it.left > 0 ? 'осталось ' + rnd(it.left) + ' км' : 'ПРОСРОЧЕНО на ' + rnd(-it.left) + ' км'}`);
    for(let i = 0; i < lines.length; i += 6){
      const text = 'Замена масла:\n' + lines.slice(i, i+6).join('\n');
      const r = await sendAll(mgrPhones, text);
      items.slice(i, i+6).forEach(it => results[it.c.unit_id].push('руководитель ' + r.join(', ')));
    }
  }
  await sb('POST', 'oil_alerts', items.map(it => ({ unit_id: it.c.unit_id, kind: it.kind, cycle: it.cycle,
    name: it.label + (it.drv ? ' · ' + it.drv.name : ''), left_km: Math.round(it.left), result: results[it.c.unit_id].join(' | ').slice(0,500) })));
  console.log('масло: отправлено напоминаний', items.length);
};
