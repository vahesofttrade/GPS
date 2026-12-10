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
/* Тестовое сообщение на сохранённые номера: вызывается кнопкой в приложении. */
export default async () => {
  try {
    const st = (await sb('GET', 'alert_settings?id=eq.1'))[0];
    const phones = normPhones(st && st.phones);
    if(!phones.length) return Response.json({ ok:false, error:'нет номеров в настройках' });
    const results = await sendAll(phones, 'Тест: уведомления о превышении скорости ТП Мониторинг работают.');
    return Response.json({ ok:true, results });
  } catch(e){ return Response.json({ ok:false, error:e.message }); }
};
