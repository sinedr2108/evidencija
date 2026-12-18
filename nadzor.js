'use strict';
/* NADZOR SERVERA (18.12.2026.): pokreće ga Planer zadataka svakih 5 minuta (zadatak EvidencijaNadzor, vidi nadzor-postavi.ps1).
   Radi neovisno o aplikaciji i o Claudeu:
   - provjeri odgovara li aplikacija na http://127.0.0.1:PORT/ (2 neuspjela pokušaja zaredom = ne radi),
   - ako ne radi, pokuša je ponovno pokrenuti (schtasks /Run zadatka EvidencijaSati),
   - pošalje e-mail administratorima (SMTP iz Postavki aplikacije) kad aplikacija stane, svakih 6 h dok ne radi i kad opet proradi,
   - upozori kad na disku s aplikacijom ostane manje od 5 GB (najviše jednom dnevno).
   Stanje pamti u data/nadzor.json. Ništa u podacima aplikacije ne mijenja. */
const fs = require('fs'), path = require('path'), http = require('http'), { execFile } = require('child_process');
const DIR = path.join(__dirname, 'data'), DB = path.join(DIR, 'db.json'), ST = path.join(DIR, 'nadzor.json');
const PORT = +process.env.PORT || 3000, TASK = process.env.NADZOR_TASK || 'EvidencijaSati', MIN_GB = +process.env.NADZOR_MIN_GB || 5;
const now = Date.now(), H = 36e5;
const rd = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const st = rd(ST, { fails: 0, down: false, since: 0, mailed: 0, restarted: 0, disk: 0 });
const save = () => { try { fs.writeFileSync(ST, JSON.stringify(st, null, 1)); } catch (e) { } };
const log = s => { const l = new Date().toISOString() + ' ' + s + '\n'; try { fs.appendFileSync(path.join(DIR, 'nadzor.log'), l); } catch (e) { } process.stdout.write(l); };
const fmt = t => new Date(t).toLocaleString('hr-HR', { timeZone: 'Europe/Zagreb' });

function ping() {
  return new Promise(res => {
    const r = http.get({ host: '127.0.0.1', port: PORT, path: '/', timeout: 15000 }, x => { x.resume(); res(x.statusCode < 500); });
    r.on('timeout', () => { r.destroy(); res(false); }); r.on('error', () => res(false));
  });
}
async function mail(subject, text) {
  const db = rd(DB, {}), m = db.smtp || {};
  const to = (process.env.NADZOR_TO ? process.env.NADZOR_TO.split(/[,;\s]+/) : (db.users || []).filter(u => u.role === 'admin' && u.email && !u.disabled && !u.deleted).map(u => u.email)).filter(Boolean);
  if (!m.host || !to.length) { log('E-mail nije poslan (nema SMTP-a ili primatelja): ' + subject); return; }
  let nm; try { nm = require('nodemailer'); } catch (e) { log('Nema nodemailera: ' + subject); return; }
  const f = String(m.from || m.user || '').trim();
  try {
    await nm.createTransport({ host: m.host, port: +m.port || 587, secure: !!m.secure, auth: m.user ? { user: m.user, pass: m.pass } : undefined })
      .sendMail({ from: /</.test(f) ? f : { name: 'TiDy Connect – nadzor', address: f }, to: to.join(', '), subject: '[TiDy Connect] ' + subject, text: text + '\n\nPoruku je poslao nadzor na serveru (nadzor.js).' });
    log('Poslan e-mail: ' + subject);
  } catch (e) { log('Slanje e-maila nije uspjelo: ' + e.message); }
}
const restart = () => new Promise(res => execFile('schtasks', ['/Run', '/TN', TASK], { windowsHide: true }, e => res(!e)));
function freeGB() { try { const s = fs.statfsSync(__dirname); return s.bavail * s.bsize / 1e9; } catch (e) { return null; } }

(async () => {
  if (process.argv.includes('--test')) { await mail('Probna poruka nadzora', 'Nadzor servera je postavljen i radi. Ovakve poruke stižu kad aplikacija stane, kad opet proradi i kad je disk skoro pun.'); return; }
  let ok = await ping();
  if (!ok) { await new Promise(r => setTimeout(r, 20000)); ok = await ping(); }
  if (ok) {
    if (st.down) { await mail('Aplikacija ponovno radi', 'Aplikacija ponovno odgovara (' + fmt(now) + '). Nije radila od ' + fmt(st.since) + '.'); log('Aplikacija ponovno radi.'); }
    Object.assign(st, { fails: 0, down: false, since: 0, mailed: 0 });
  } else {
    st.fails++;
    if (!st.down) { st.down = true; st.since = now; }
    log('Aplikacija ne odgovara (' + st.fails + '. provjera zaredom).');
    if (now - st.restarted > 10 * 60e3) { st.restarted = now; const r = await restart(); log('Ponovno pokretanje zadatka ' + TASK + (r ? ' zatraženo.' : ' nije uspjelo.')); }
    /* prvi e-mail nakon dvije uzastopne provjere (≈ 10 min), zatim podsjetnik svakih 6 h */
    if (st.fails >= 2 && (!st.mailed || now - st.mailed > 6 * H)) {
      st.mailed = now;
      await mail('Aplikacija NE RADI', 'Aplikacija na serveru ne odgovara od ' + fmt(st.since) + ' (port ' + PORT + ').\nNadzor je pokušao ponovno pokrenuti zadatak ' + TASK + ', ali aplikacija i dalje ne odgovara.\nProvjerite server (je li uključen, radi li zadatak ' + TASK + ' u Planeru zadataka).');
    }
  }
  const g = freeGB();
  if (g !== null && g < MIN_GB && now - st.disk > 24 * H) { st.disk = now; await mail('Malo prostora na disku', 'Na disku s aplikacijom ostalo je ' + g.toFixed(1) + ' GB slobodnog prostora. Kad se disk napuni, aplikacija ne može spremati podatke.'); }
  save();
})();
