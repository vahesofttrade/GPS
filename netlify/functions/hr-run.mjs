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
/* Раз в час: читает сотрудников из HR-проекта (только через защищённую функцию fleet_people_export,
   где отдаются лишь ФИО, телефон, статус и дата увольнения) и обновляет статус наших водителей.
   Если водитель стал уволенным, а за ним числится машина — руководителю уходит SMS «замените водителя». */


const digits = s => String(s || '').replace(/\D/g, '');
const tail = s => digits(s).slice(-8);                                  // 93767123 — без кода страны и нуля
const normName = s => String(s || '').toLowerCase().replace(/\u0565\u0582/g, '\u0587').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const shortName = s => { const t = normName(s).split(' ').filter(Boolean); return t.length >= 2 ? t[0] + ' ' + t[t.length-1] : ''; };
function buildShort(people){ const m = {}; people.forEach(p => { const k = shortName(p.full_name); if(k) (m[k] = m[k] || []).push(p); }); return m; }
function findShort(m, name){ const a = m[shortName(name)]; return a && a.length === 1 ? a[0] : null; }
const FIRED_WORDS = (process.env.HR_FIRED_STATUSES || 'dismissed,fired,terminated,inactive,уволен,уволена,уволенный,уволенные,dismiss').split(',').map(x => x.trim().toLowerCase());

async function run(){
  const url = process.env.HR_SUPABASE_URL, key = process.env.HR_SUPABASE_KEY, secret = process.env.HR_SYNC_SECRET;
  if(!url || !key || !secret){ return { ok:false, error:'нет HR_SUPABASE_URL / HR_SUPABASE_KEY / HR_SYNC_SECRET' }; }

  const r = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/fleet_people_export', {
    method:'POST',
    headers:{ apikey:key, Authorization:'Bearer ' + key, 'Content-Type':'application/json' },
    body: JSON.stringify({ p_secret: secret })
  });
  if(!r.ok){ return { ok:false, error:'HR: ошибка ' + r.status + ': ' + (await r.text()).slice(0,200) }; }
  const people = await r.json();

  const today = new Date(Date.now() + 4*3600*1000).toISOString().slice(0,10);
  const byTail = {}, byName = {}; const byShort = buildShort(people);
  people.forEach(p => {
    if(tail(p.phone).length === 8) byTail[tail(p.phone)] = p;
    if(normName(p.full_name)) byName[normName(p.full_name)] = p;
  });
  const isFired = p => !!p && ((p.dismissal_date && p.dismissal_date <= today) || FIRED_WORDS.includes(String(p.status || '').toLowerCase()));

  const drivers = await sb('GET', 'drivers?select=*&limit=2000');
  const asg = await sb('GET', 'assignments?select=*&date_from=lte.' + today + '&order=date_from.desc&limit=3000');
  const carsArr = await sb('GET', 'cars?select=unit_id,plate,name&limit=1000').catch(() => []);
  const carLbl = id => { const c = carsArr.find(x => x.unit_id === id); return c ? ((c.plate || '') + ' ' + (c.name || '')).trim() : String(id); };

  const newlyFired = [];
  let updated = 0, matched = 0;
  for(const d of drivers){
    const p = (tail(d.phone).length === 8 && byTail[tail(d.phone)]) || byName[normName(d.name)] || findShort(byShort, d.name);
    if(!p) continue;
    matched++;
    const fired = isFired(p);
    const wasFired = d.status === 'уволен';
    const patch = {};
    if(fired !== wasFired){ patch.status = fired ? 'уволен' : 'работает'; }
    if(fired && (d.fired_date || null) !== (p.dismissal_date || today)) patch.fired_date = p.dismissal_date || today;
    if(!fired && d.fired_date) patch.fired_date = null;
    if(d.hr_id !== p.id) patch.hr_id = p.id;
    if(!Object.keys(patch).length) continue;
    await sb('PATCH', 'drivers?id=eq.' + d.id, patch);
    updated++;
    if(fired && !wasFired) newlyFired.push(d);
  }

  /* SMS руководителю о новых увольнениях, у которых есть машина */
  if(newlyFired.length){
    try {
      const st = (await sb('GET', 'alert_settings?id=eq.1'))[0];
      const phones = st && st.notify_manager !== false ? normPhones(st.phones) : [];
      const lines = [];
      for(const d of newlyFired){
        const a = asg.find(x => x.driver_id === d.id && (!x.date_to || x.date_to >= today));
        lines.push(a ? `${d.name} уволен, машина ${carLbl(a.unit_id)} — замените водителя` : `${d.name} уволен (машины нет)`);
      }
      if(phones.length && lines.length) await sendAll(phones, 'Увольнение:\n' + lines.join('\n'));
    } catch(e){ console.error('SMS об увольнении не отправлена:', e.message); }
  }
  return { ok:true, hr_сотрудников: people.length, найдено_у_нас: matched, обновлено: updated, новых_увольнений: newlyFired.map(d => d.name) };
}

/* Запуск вручную: /.netlify/functions/hr-run?key=ВАШ_HR_SYNC_SECRET */
export default async (req) => {
  try {
    const key = new URL(req.url).searchParams.get('key');
    if(!process.env.HR_SYNC_SECRET || key !== process.env.HR_SYNC_SECRET) return Response.json({ ok:false, error:'добавьте в адрес ?key=ВАШ_СЕКРЕТ' }, { status:403 });
    return Response.json(await run(), { headers:{ 'Content-Type':'application/json; charset=utf-8' } });
  } catch(e){ return Response.json({ ok:false, error:e.message }); }
};
