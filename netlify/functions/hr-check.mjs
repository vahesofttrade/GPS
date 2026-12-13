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
/* Проверка подключения к HR: только чтение, ничего не меняет и SMS не шлёт.
   Открыть в браузере:  https://ВАШ-САЙТ.netlify.app/.netlify/functions/hr-check?key=ВАШ_HR_SYNC_SECRET */
const digits = s => String(s || '').replace(/\D/g, '');
const tail = s => digits(s).slice(-8);
const normName = s => String(s || '').toLowerCase().replace(/\u0565\u0582/g, '\u0587').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const shortName = s => { const t = normName(s).split(' ').filter(Boolean); return t.length >= 2 ? t[0] + ' ' + t[t.length-1] : ''; };
function buildShort(people){ const m = {}; people.forEach(p => { const k = shortName(p.full_name); if(k) (m[k] = m[k] || []).push(p); }); return m; }
function findShort(m, name){ const a = m[shortName(name)]; return a && a.length === 1 ? a[0] : null; }
const FIRED_WORDS = (process.env.HR_FIRED_STATUSES || 'dismissed,fired,terminated,inactive,уволен,уволена,уволенный,уволенные,dismiss').split(',').map(x => x.trim().toLowerCase());

export default async (req) => {
  try {
    const key = new URL(req.url).searchParams.get('key');
    const url = process.env.HR_SUPABASE_URL, anon = process.env.HR_SUPABASE_KEY, secret = process.env.HR_SYNC_SECRET;
    const missing = ['HR_SUPABASE_URL','HR_SUPABASE_KEY','HR_SYNC_SECRET'].filter(n => !process.env[n]);
    if(missing.length) return Response.json({ ok:false, step:'переменные Netlify', error:'не заданы: ' + missing.join(', ') });
    if(key !== secret) return Response.json({ ok:false, step:'доступ', error:'добавьте в адрес ?key=ВАШ_СЕКРЕТ (значение HR_SYNC_SECRET)' }, { status:403 });

    const r = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/fleet_people_export', {
      method:'POST', headers:{ apikey:anon, Authorization:'Bearer ' + anon, 'Content-Type':'application/json' },
      body: JSON.stringify({ p_secret: secret })
    });
    if(!r.ok) return Response.json({ ok:false, step:'чтение HR-базы', http:r.status, error:(await r.text()).slice(0,300),
      hint:'403/401 — неверный ключ anon; 400 «forbidden» — секрет в SQL и в Netlify не совпадает; 404 — SQL hr_fleet_export.sql не выполнен' });
    const people = await r.json();

    const today = new Date(Date.now() + 4*3600*1000).toISOString().slice(0,10);
    const byTail = {}, byName = {}; const byShort = buildShort(people);
    people.forEach(p => { if(tail(p.phone).length === 8) byTail[tail(p.phone)] = p; if(normName(p.full_name)) byName[normName(p.full_name)] = p; });
    const isFired = p => !!p && ((p.dismissal_date && p.dismissal_date <= today) || FIRED_WORDS.includes(String(p.status || '').toLowerCase()));
    const drivers = await sb('GET', 'drivers?select=*&limit=2000');

    const matched = [], notFound = [];
    for(const d of drivers){
      const byPhone = tail(d.phone).length === 8 ? byTail[tail(d.phone)] : null;
      const byFull = byName[normName(d.name)]; const p = byPhone || byFull || findShort(byShort, d.name);
      if(!p){ notFound.push(d.name); continue; }
      matched.push({ driver:d.name, hr_name:p.full_name, match: byPhone ? 'по телефону' : byFull ? 'по ФИО' : 'по имени и фамилии (без отчества)', hr_status:p.status, dismissal_date:p.dismissal_date,
        будет_отмечен: isFired(p) ? 'УВОЛЕН' : 'работает', сейчас_у_нас: d.status || 'работает' });
    }
    const statuses = {}; people.forEach(p => { statuses[p.status] = (statuses[p.status] || 0) + 1; });
    return Response.json({ ok:true, hr_сотрудников: people.length, hr_статусы: statuses, наших_водителей: drivers.length,
      найдено: matched.length, не_найдено_в_HR: notFound, детали: matched }, { headers:{ 'Content-Type':'application/json; charset=utf-8' } });
  } catch(e){ return Response.json({ ok:false, error:e.message }); }
};
