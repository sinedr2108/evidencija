'use strict';
const http=require('http'),crypto=require('crypto'),fs=require('fs'),path=require('path'),Push=require('./push.js');
/* Iza Cloudflare Tunnela svi zahtjevi dolaze s localhosta; pravu adresu klijenta vjerujemo samo u tom slučaju. */
const clientIp=req=>{const a=req.socket.remoteAddress||'';return /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(a)&&req.headers['cf-connecting-ip']?String(req.headers['cf-connecting-ip']).slice(0,64):a};
const PORT=+process.env.PORT||3000,DIR=path.join(__dirname,'data'),DB=path.join(DIR,'db.json');
fs.mkdirSync(DIR,{recursive:true});
const db=fs.existsSync(DB)?JSON.parse(fs.readFileSync(DB,'utf8')):{users:[],entries:[],closed:[],sites:[],meals:['Vlastiti trošak','Restoran 1','Restoran 2','Restoran 3','Ostali restorani'],secret:crypto.randomBytes(32).toString('hex')};
/* rev: broj izmjene podataka (samo u memoriji); preglednici ga povremeno provjeravaju i osvježe prikaz kad se promijeni */
let rev=Date.now();
const save=()=>{fs.writeFileSync(DB+'.tmp',JSON.stringify(db));fs.renameSync(DB+'.tmp',DB);rev++};
/* ===== Podaci se nasljeđuju iz svake prethodne verzije =====
   db.version je verzija oblika podataka. Nova verzija aplikacije nikad ne briše ni ne preimenuje postojeće podatke,
   nego ih po potrebi nadogradi kroz MIGRATIONS (svaka se izvodi točno jednom, redom). Prije svake nadogradnje
   i pri svakom pokretanju sprema se kopija u data/backup. Starija verzija aplikacije odbija raditi s novijim podacima. */
const DATA_VERSION=24;
const MIGRATIONS={
  1:d=>{ /* početna verzija: osiguraj sve zbirke koje su dodavane tijekom razvoja */
    for(const k of ['users','entries','closed','sites','requests','slreq','gorq','obav'])if(!Array.isArray(d[k]))d[k]=[];
    for(const k of ['prijenos','godisnji'])if(!d[k]||typeof d[k]!=='object')d[k]={};
    if(!Array.isArray(d.meals)||!d.meals.length)d.meals=['Vlastiti trošak','Restoran 1','Restoran 2','Restoran 3','Ostali restorani'];
    if(!d.secret)d.secret=crypto.randomBytes(32).toString('hex');
  },
  2:d=>{ /* postavke e-maila (SMTP) i javna adresa aplikacije, uređuju se u aplikaciji */
    if(!d.smtp||typeof d.smtp!=='object')d.smtp={};if(typeof d.appUrl!=='string')d.appUrl='';
  },
  3:d=>{ /* obavijesti radnicima vrijede do zadnjeg datuma koji spominju (dan poslije se ne prikazuju) */
    for(const o of d.obav||[])if(o.until===undefined){const m=[...String(o.text||'').matchAll(/(\d{2})\.(\d{2})\.(\d{4})\./g)].pop();o.until=m?m[3]+'-'+m[2]+'-'+m[1]:''}
  },
  4:d=>{ /* poruke administratora radnicima */ if(!Array.isArray(d.poruke))d.poruke=[]; },
  5:d=>{ /* zahtjevi za novo gradilište i obavijesti o novim gradilištima */ if(!Array.isArray(d.sitereq))d.sitereq=[];if(!Array.isArray(d.siteNews))d.siteNews=[];const n=Date.now();(d.users||[]).forEach(u=>{if(!u.siteSeen)u.siteSeen=n}) },
  6:d=>{ /* pošta radnika: što je radnik ručno obrisao iz svoje pošte (zapisi ostaju) */ if(!d.inboxDel||typeof d.inboxDel!=='object')d.inboxDel={};if(!d.inboxCleaned){const n=new Date();d.inboxCleaned=n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')} },
  7:d=>{ /* otpremnice (fotografije su datoteke u data/otpremnice) */ if(!Array.isArray(d.otpremnice))d.otpremnice=[]; },
  8:d=>{ /* otpremnice: gradilišta koja je administrator ručno upisao (vrijede samo u Otpremnicama) */ if(!Array.isArray(d.otpSites))d.otpSites=[]; },
  9:d=>{ /* djelomična administratorska prava radnika po grupama: 'ot' Otpremnice, 'ev' Evidencija radnog vremena, 'al' Alat */ (d.users||[]).forEach(u=>{if(!Array.isArray(u.prava))u.prava=[]}) },
  10:d=>{ /* NARUČI MATERIJAL: narudžbe materijala radnika */ if(!Array.isArray(d.narudzbe))d.narudzbe=[]; },
  11:d=>{ /* VODITELJ RADOVA: nova uloga role:'vod' (samo administratorski dio, odabrane funkcije u u.prava); postojeći korisnici se ne mijenjaju */ (d.users||[]).forEach(u=>{if(!Array.isArray(u.prava))u.prava=[]}) },
  12:d=>{ /* OBRAĐENO: narudžbe imaju status obrade (obr: null = neobrađeno) i povijest prosljeđivanja (fwd); otpSeen = kad je korisnik zadnji put otvorio Otpremnice u administraciji (značka) */
    (d.narudzbe||[]).forEach(o=>{if(o.obr===undefined)o.obr=null;if(!Array.isArray(o.fwd))o.fwd=[]});const n=Date.now();(d.users||[]).forEach(u=>{if(!u.otpSeen)u.otpSeen=n}) },
  13:d=>{ /* PUSH OBAVIJESTI: ključevi poslužitelja (VAPID) i pretplate preglednika {uid,endpoint,keys,prijava,ts} */ if(!Array.isArray(d.push))d.push=[];if(!d.vapid||!d.vapid.pub)d.vapid=Push.vapidKeys() },
  14:d=>{ /* NAUČNIK: Bolest i Odobren izostanak vrijede 0 sati */ (d.entries||[]).forEach(e=>{if(e.vrsta==='Bolest'||e.vrsta==='Odobren izostanak')e.hours=0}) },
  15:d=>{ /* PRIJENOS U SLJEDEĆI MJESEC: ručna vrijednost administratora {uid|mjesec: sati}; bez nje vrijedi višak sati za slobodan dan na kraju mjeseca */ if(!d.prijenosOut||typeof d.prijenosOut!=='object')d.prijenosOut={} },
  16:d=>{ /* SERVIS – RADNI NALOZI: nalozi koje administrator zadaje radnicima i zapisnici o izvršenom servisu; pravo grupe 'sv' */ if(!Array.isArray(d.servisi))d.servisi=[];if(!d.tvrtka||typeof d.tvrtka!=='object')d.tvrtka={naziv:'TiD-INTEL d.o.o.',adresa:'',oib:'',tel:'',email:'',web:'www.tid-intel.hr',iban:''} },
  17:d=>{ /* ALAT – ZADUŽIVANJE ALATA: popis alata s putem alata, zahtjevi za zaduženje i izdavatelji alata (Postavke → Alat); pravo grupe 'al' */ if(!Array.isArray(d.alati))d.alati=[];if(!Array.isArray(d.alatZah))d.alatZah=[];if(!Array.isArray(d.alatIzd))d.alatIzd=[] },
  18:d=>{ /* ALAT: inventarni broj SA-001… (redom unosa, db.alatZadnji) i datum nabave (alat.nabava) */ require('./core.js').alInv(d);(d.alati||[]).forEach(o=>{if(o.nabava===undefined)o.nabava=''}) },
  19:d=>{ /* ALAT: grupe alata {id,naziv} (upisuje izdavatelj alata) i grupa svakog alata (alat.grupa, '' = bez grupe) */ if(!Array.isArray(d.alatGrupe))d.alatGrupe=[];(d.alati||[]).forEach(o=>{if(o.grupa===undefined)o.grupa=''}) },
  20:d=>{ /* DANI BEZ UNOSA: administrator radniku označi dan za koji se ništa ne upisuje {id,uid,date,note,ts,by} */ if(!Array.isArray(d.bezUnosa))d.bezUnosa=[] },
  21:d=>{ /* PRIVICI U OBAVIJESTIMA RADNICIMA: poruke[].files=[{f,name,size}], datoteke u data/poruke */ (d.poruke||[]).forEach(p=>{if(!Array.isArray(p.files))p.files=[]}) },
  22:d=>{ /* RUČNO STANJE SATI ZA SLOBODAN DAN: vrijeme upisa {uid|mjesec: ts}; postojeći ručni upisi uneseni su prvog dana u mjesecu (Denis 19.11.2026.), pa vrijede od početka tog mjeseca */ if(!d.prijenosOutTs||typeof d.prijenosOutTs!=='object')d.prijenosOutTs={};Object.keys(d.prijenosOut||{}).forEach(k=>{const m=k.split('|')[1]||'';if(!d.prijenosOutTs[k]&&/^\d{4}-\d{2}$/.test(m))d.prijenosOutTs[k]=new Date(+m.slice(0,4),+m.slice(5,7)-1,1).getTime()}) },
  23:d=>{ /* NAJBOLJI DJELATNIK – TAJNO GLASANJE: postavke (db.glas), tko je glasao (db.glasali) i zbroj glasova po kandidatu (db.glasovi), odvojeno i bez veze */ require('./glasanje.js').migracija(d) },
  24:d=>{ /* DNEVNIK PROMJENA: trajni zapis promjena administratora, voditelja radova i radnika s pravima {id,ts,uid,name,t,o,d}, čuva se 2 godine */ if(!Array.isArray(d.dnevnik))d.dnevnik=[] },
};
const BK=path.join(DIR,'backup');
const stamp=()=>new Date().toISOString().replace(/[-:]/g,'').replace('T','-').slice(0,13);
function backup(tag){if(!fs.existsSync(DB))return;fs.mkdirSync(BK,{recursive:true});fs.copyFileSync(DB,path.join(BK,'db-'+tag+'-'+stamp()+'.json'));
  const old=fs.readdirSync(BK).filter(f=>f.startsWith('db-start-')).sort();old.slice(0,Math.max(0,old.length-30)).forEach(f=>fs.unlinkSync(path.join(BK,f)))}
{const v=db.version||0;
  if(v>DATA_VERSION){console.error('Podaci su iz novije verzije aplikacije (verzija podataka '+v+', ova aplikacija podržava '+DATA_VERSION+'). Instalirajte noviju verziju; podaci nisu dirani.');process.exit(1)}
  backup('start');
  if(v<DATA_VERSION){if(fs.existsSync(DB))backup('prije-v'+DATA_VERSION);for(let i=v+1;i<=DATA_VERSION;i++)MIGRATIONS[i](db);db.version=DATA_VERSION;save();if(v)console.log('Podaci nadograđeni s verzije '+v+' na '+DATA_VERSION+'.')}}
const hash=(p,s)=>crypto.scryptSync(p,s,32).toString('hex');
const sign=id=>id+'.'+crypto.createHmac('sha256',db.secret).update(id).digest('hex');
const ym=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
const nameOf=id=>(db.users.find(u=>u.id===id)||{}).name||'?';
function addUser(name,username,pw,role,email){const salt=crypto.randomBytes(16).toString('hex');const u={id:crypto.randomBytes(8).toString('hex'),name,username:username.toLowerCase(),salt,hash:hash(pw,salt),role,email:email||'',siteSeen:Date.now()};db.users.push(u);return u}
if(!db.users.length){const pw=process.env.ADMIN_PASS||crypto.randomBytes(5).toString('hex'),un=process.env.ADMIN_USER||'admin';addUser('Administrator',un,pw,'admin','');save();console.log('Prvi administrator: '+un+' / '+pw)}

const Core=require('./core.js'),core=Core(db),dn=Core.dn(db);
const Glas=require('./glasanje.js')(db);
const {VRSTE,NERAD,check,rec}=core;
const strs=a=>[...new Set((Array.isArray(a)?a:[]).map(s=>String(s).trim()).filter(Boolean))];
const pad=n=>String(n).padStart(2,'0');
const todayStr=()=>{const d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())};
const flt=q=>({uid:String(q.uid||''),site:String(q.site||''),vrsta:String(q.vrsta||'')});
/* SMTP: postavke iz aplikacije (Postavke → E-mail), a ako nisu upisane, iz varijabli okruženja (pokreni.bat). */
function smtpCfg(){const m=db.smtp||{};if(m.host)return{host:m.host,port:+m.port||587,secure:!!m.secure,user:m.user||'',pass:m.pass||'',from:m.from||m.user||''};
  if(process.env.SMTP_HOST)return{host:process.env.SMTP_HOST,port:+process.env.SMTP_PORT||587,secure:process.env.SMTP_SECURE==='1',user:process.env.SMTP_USER||'',pass:process.env.SMTP_PASS||'',from:process.env.MAIL_FROM||process.env.SMTP_USER||''};return null}
function mailer(){let nm;try{nm=require('nodemailer')}catch(e){return{err:'Nije instaliran nodemailer. Na serveru u mapi aplikacije pokrenite: npm install nodemailer'}}
  const c=smtpCfg();if(!c)return{err:'E-mail (SMTP) nije podešen. Administrator ga upisuje u Postavkama.'};
  /* Pošiljatelj je obavezan: bez zaglavlja From poruka stiže "bez pošiljatelja", a Gmail i drugi vanjski poslužitelji je odbijaju. */
  const f=String(c.from||c.user||'').trim();if(!/@/.test(f))return{err:'Upišite Pošiljatelja (npr. sihterica@tid-intel.hr) u Postavkama → E-mail.'};
  const from=/</.test(f)?f:{name:'TiDy Connect',address:f};
  const t=nm.createTransport({host:c.host,port:c.port,secure:c.secure,auth:c.user?{user:c.user,pass:c.pass}:undefined});
  /* Ako poslužitelj odbije primatelja, javi grešku umjesto "poslano". */
  const send=async m=>{const i=await t.sendMail(m);if(i&&i.rejected&&i.rejected.length)throw new Error('Poslužitelj je odbio primatelja '+i.rejected.join(', ')+(i.response?' ('+i.response+')':''));return i};
  return{t:{sendMail:send},from}}
async function mail(month){
  const M=mailer();if(M.err)return M.err;
  const to=db.users.filter(u=>u.role==='admin'&&u.email&&!u.disabled&&!u.deleted).map(u=>u.email);
  if(!to.length)return 'Nijedan administrator nema upisanu e-mail adresu.';
  const t=M.t;
  const ms=core.missing(month,{},todayStr()),pend=db.requests.filter(r=>r.status==='open').length+db.slreq.filter(r=>r.status==='open').length;
  let text='U privitku je mjesečni izvještaj (Excel) za '+month+'.';
  if(ms.length)text+='\n\nRadnici bez unosa za prošle radne dane:\n'+ms.map(r=>'- '+r.name+': '+r.dates.length+' dana').join('\n');
  if(pend)text+='\n\nZahtjeva na čekanju (otvaranje mjeseca i slobodan dan): '+pend;
  await t.sendMail({from:M.from,to,subject:'Izvještaj o radnom vremenu '+month,text,attachments:[{filename:'izvjestaj-'+month+'.xlsx',content:Buffer.from(core.xlsx(month,{},todayStr()))}]});
  return 'Poslano na: '+to.join(', ');
}
setInterval(()=>{const n=new Date(),t=new Date(+n+864e5),m=ym(n);
  if(t.getDate()===1&&n.getHours()>=23&&db.lastMail!==m){db.lastMail=m;save();mail(m).then(console.log,console.error)}},6e5);
/* Automatsko čišćenje pošte radnika početkom svakog mjeseca (ostaje 5 najnovijih stavki; zapisi se ne brišu, samo skrivaju) */
const inboxTick=()=>{const m=ym(new Date());if(db.inboxCleaned===m)return;db.users.filter(u=>u.role==='user').forEach(u=>core.inboxClean(u.id));db.inboxCleaned=m;save()};inboxTick();setInterval(inboxTick,6e5);

/* ---- rute ---- */
const routes=[],R=(m,p,a,f)=>routes.push([m,new RegExp('^'+p.replace(/:\w+/g,'([^/]+)')+'$'),a,f,m+' '+p]);
/* GRUPE: radnik može dobiti administratorska prava samo za pojedine grupe; razina rute 'ot'/'iz'/... to provjerava na serveru.
   VODITELJ RADOVA (role 'vod') nije radnik: koristi samo administratorski dio i to pojedine funkcije: ot, nm, sv (Servis – radni nalozi), al, funkcije Evidencije (EVF) i 'ak' Aktivnosti radnika.
   Grupa 'ev' uključuje sve funkcije Evidencije; can(u,'ev') znači "barem jedna funkcija Evidencije".
   Razina rute može biti i popis (dovoljna je jedna od navedenih funkcija). */
const GRUPE=['ot','ev','al','nm','sv'],EVF=['iz','sl','go','gr','st','ob','po','zh'],FUNK=['ot','nm','sv','al',...EVF,'ak'];
const can=(u,g)=>{if(!u)return false;if(Array.isArray(g))return g.some(x=>can(u,x));if(u.role==='admin')return true;
  if((u.role!=='user'&&u.role!=='vod')||u.disabled||u.deleted||!Array.isArray(u.prava))return false;const p=u.prava;
  return p.includes(g)||(EVF.includes(g)&&p.includes('ev'))||(g==='ev'&&p.some(x=>EVF.includes(x)))};
const pravaOf=u=>u.role==='vod'?FUNK.filter(g=>can(u,g)):u.role==='user'?GRUPE.filter(g=>Array.isArray(u.prava)&&u.prava.includes(g)):[];
const uloga=r=>r==='admin'||r==='vod'?r:'user';
/* naučnik je radnik (role 'user') s oznakom nau; u API-ju korisnika uloga 'nau' */
const noNau=c=>c.u.nau&&(c.send(403,{e:'Naučnik koristi samo šihtericu.'}),true);
/* otpremnicu šalju radnici, a od 18.12.2026. i administratori te svi s pravom na Otpremnice */
const noOtp=c=>c.u.role!=='user'&&!can(c.u,'ot')&&(c.send(403,{e:'Nemate pravo slati otpremnice.'}),true);
const noAdm=c=>c.u.role!=='user'&&(c.send(403,{e:c.u.role==='vod'?'Voditelj radova ne unosi radno vrijeme.':'Administratori ne unose radno vrijeme.'}),true);
const valid=m=>/^\d{4}-\d{2}$/.test(m||'');
const fails={};
/* ===== Aktivnosti radnika za obavijesti administratoru =====
   Svaka uspješna radnja radnika zapisuje se u memoriju (zadnjih 300, ne u db.json). Administratorov preglednik ih
   svakih 10 s dohvaća (/api/aktivnost) i prikazuje kao skočnu obavijest u Windowsima. pre() se izvodi prije radnje
   (npr. podaci unosa koji se briše), f() nakon uspjeha i vraća [naslov, detalji]. */
const BOOT=Date.now().toString(36),akt=[];let aktSeq=0;
const aktD=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')?d.slice(8,10)+'.'+d.slice(5,7)+'.'+d.slice(0,4)+'.':String(d||''),aktM=m=>/^\d{4}-\d{2}$/.test(m||'')?m.slice(5,7)+'/'+m.slice(0,4):String(m||'');
const aktE=e=>e?aktD(e.date)+' · '+(e.vrsta||'Redovan rad')+(e.site?' · '+e.site:'')+' · '+String(e.hours).replace('.',',')+' h'+(e.meal?' · '+e.meal:'')+(e.teren?' · teren':''):'';
const aktR=(k,c)=>db[k].find(x=>x.id===c.p[0]&&x.uid===c.u.id),aktN=t=>t?'\nNapomena: '+t:'',aktS=t=>{t=String(t||'');return t.length>160?t.slice(0,157)+'…':t};
const AKT={
  'POST /api/login':{f:()=>['Prijava u aplikaciju','']},
  'POST /api/entries':{f:(c,_,o)=>['Novi unos radnog vremena',aktE(o)]},
  'PUT /api/entries/:id':{pre:c=>aktE(db.entries.find(x=>x.id===c.p[0])),f:(c,was,o)=>['Izmjena unosa radnog vremena',aktE(o)+(was&&was!==aktE(o)?'\nPrije: '+was:'')]},
  'DELETE /api/entries/:id':{pre:c=>aktE(db.entries.find(x=>x.id===c.p[0]&&x.uid===c.u.id)),f:(c,was)=>['Obrisan unos radnog vremena',was]},
  'POST /api/close':{f:c=>['Završen mjesec','Mjesec '+aktM(c.b.month)]},
  'POST /api/slreq':{f:c=>['Zahtjev za slobodan dan',aktD(c.b.date)+aktN(aktS(c.b.reason))]},
  'POST /api/gorq':{f:(c,_,o)=>['Zahtjev za godišnji odmor',aktD(c.b.from)+(c.b.to&&c.b.to!==c.b.from?' – '+aktD(c.b.to):'')+(o&&o.dana?' ('+o.dana+' dana)':'')+aktN(aktS(c.b.reason))]},
  'POST /api/requests':{f:c=>['Zahtjev za ponovno otvaranje mjeseca','Mjesec '+aktM(c.b.month)+aktN(aktS(c.b.reason))]},
  'POST /api/sitereq':{f:c=>['Zahtjev za novo gradilište',aktS(c.b.text)]},
  'DELETE /api/slreq/:id':{pre:c=>aktR('slreq',c),f:(c,q)=>['Povučen zahtjev za slobodan dan',q?aktD(q.date):'']},
  'DELETE /api/gorq/:id':{pre:c=>aktR('gorq',c),f:(c,q)=>['Povučen zahtjev za godišnji odmor',q?aktD(q.dates[0])+(q.dates.length>1?' – '+aktD(q.dates[q.dates.length-1]):''):'']},
  'DELETE /api/requests/:id':{pre:c=>aktR('requests',c),f:(c,q)=>['Povučen zahtjev za otvaranje mjeseca',q?'Mjesec '+aktM(q.month):'']},
  'DELETE /api/sitereq/:id':{pre:c=>aktR('sitereq',c),f:(c,q)=>['Povučen zahtjev za novo gradilište',q?aktS(q.text):'']},
  'POST /api/otpremnice':{f:c=>{const n=(Array.isArray(c.b.files)?c.b.files.length:0);return['Nova otpremnica',(c.b.site===core.OTP_ADMIN?'Odluka administratora':String(c.b.site||''))+' · '+aktD(c.b.date)+' · '+n+(n===1?' fotografija':n<5?' fotografije':' fotografija')+aktN(aktS(c.b.note))]}},
  'DELETE /api/otpremnice/:id':{pre:c=>db.otpremnice.find(x=>x.id===c.p[0]),f:(c,o)=>['Obrisana otpremnica',o?(o.site||'Odluka administratora')+' · '+aktD(o.date):'']},
  'POST /api/otpremnice/:id/odgovor':{pre:c=>db.otpremnice.find(x=>x.id===c.p[0]),f:(c,o)=>['Odgovor na pitanje o otpremnici',(o?(core.otpSite(o,o.files[0])||'Odluka administratora')+' · '+aktD(o.date)+'\n':'')+aktS(c.b.text)]},
  'POST /api/poruke/:id/read':{pre:c=>db.poruke.find(x=>x.id===c.p[0]),f:(c,p)=>['Pročitana poruka',p?aktS(p.text):'']},
  'POST /api/narudzbe':{f:(c,_,o)=>[o&&o.isp?'Ispravljena odbijena narudžba materijala (ponovno poslana)':o&&o.izm?'Narudžba materijala izmijenjena':c.b.send?'Narudžba materijala poslana':'Narudžba materijala spremljena (nije poslana)',String(c.b.site||'')+' · primatelj: '+core.nameOf(String(c.b.adminId||''))+' · stavki: '+(Array.isArray(c.b.items)?c.b.items.length:0)]},
  'DELETE /api/narudzbe/:id':{pre:c=>db.narudzbe.find(x=>x.id===c.p[0]&&x.uid===c.u.id),f:(c,o)=>['Obrisana neposlana narudžba materijala',o?o.site+' · stavki: '+o.items.length:'']},
  'POST /api/servisi/:id/zapisnik':{pre:c=>db.servisi.find(x=>x.id===c.p[0]),f:(c,o)=>['Zapisnik o izvršenom servisu',o?o.broj+' · '+o.klijent+' · '+o.adresa+(c.b.stanje==='dalje'?'\nPotrebna dodatna intervencija':''):'']},
  'POST /api/alati/:id/zahtjev':{pre:c=>db.alati.find(x=>x.id===c.p[0]),f:(c,o)=>['Zahtjev za zaduženje alata',(o?o.naziv+' · trenutno: '+(o.uid?core.nameOf(o.uid)+' · '+o.site:Core.AL_SKL):'')+(c.b.site?'\nZa gradilište: '+aktS(c.b.site):'')+aktN(aktS(c.b.nap))]},
  'POST /api/alati/:id/predaj':{pre:c=>db.alati.find(x=>x.id===c.p[0]),f:(c,o)=>['Predaja alata (čeka potvrdu)',(o?o.naziv:'')+' → '+(c.b.to==='skl'?Core.AL_SKL:core.nameOf(String(c.b.to||''))+' · '+aktS(c.b.site))+' · '+aktD(c.b.datum)+aktN(aktS(c.b.nap))]},
  'POST /api/alati/:id/primi':{pre:c=>{const o=db.alati.find(x=>x.id===c.p[0]);return o&&o.pred?{n:o.naziv,p:{...o.pred}}:null},f:(c,x)=>['Potvrđen primitak alata',x?x.n+' · od: '+(x.p.from==='skl'?Core.AL_SKL:core.nameOf(x.p.from))+' · '+x.p.site+' · '+aktD(x.p.datum):'']},
  'POST /api/password':{f:()=>['Promjena lozinke','']}
};
/* push osim onima s Aktivnostima ide i administratorima te grupe (g) i primatelju narudžbe (to) */
/* bez push obavijesti (ostaju samo u popisu Aktivnosti radnika): prijava i unosi radnog vremena */
const AKNP=new Set(['POST /api/login','POST /api/entries','PUT /api/entries/:id','DELETE /api/entries/:id']);
const AKG={'POST /api/slreq':'sl','POST /api/gorq':'go','POST /api/requests':'iz','POST /api/sitereq':'gr','POST /api/otpremnice':'ot','POST /api/otpremnice/:id/odgovor':'ot','POST /api/servisi/:id/zapisnik':'sv'};
/* AKH: na koju stavku vodi push obavijest i klik u Aktivnostima (#it-<vrsta>-<id>, klijent itGo) */
const akLast=(k,uid)=>{const l=db[k].filter(x=>x.uid===uid);return l.length?l[l.length-1].id:''},akIt=(v,id)=>id?'it-'+v+'-'+id:'';
const AKH={'POST /api/slreq':c=>akIt('sl',akLast('slreq',c.u.id)),'POST /api/gorq':c=>akIt('go',akLast('gorq',c.u.id)),'POST /api/requests':c=>akIt('mj',akLast('requests',c.u.id)),'POST /api/sitereq':c=>akIt('gr',akLast('sitereq',c.u.id)),
  'POST /api/otpremnice':c=>akIt('ot',akLast('otpremnice',c.u.id)),'POST /api/otpremnice/:id/odgovor':c=>akIt('ot',c.p[0]),'POST /api/narudzbe':(c,o)=>o&&o.id&&c.b.send?akIt('nm',o.id):'','POST /api/servisi/:id/zapisnik':c=>akIt('sv',c.p[0]),
  'POST /api/alati/:id/zahtjev':()=>'aal','POST /api/alati/:id/predaj':()=>'aal','POST /api/alati/:id/primi':()=>'aal','POST /api/close':()=>'aiz'};
function aktAdd(u,t,d,x){const a={id:++aktSeq,ts:Date.now(),uid:u.id,name:u.name,t,d:d||'',login:t==='Prijava u aplikaciju',h:(x&&x.h)||''};akt.push(a);if(akt.length>300)akt.shift();if(!(x&&x.np))pushAkt(a,x||{})}
/* PUSH obavijesti na sve uređaje na kojima je korisnik uključio obavijesti (računalo, Android, iPhone).
   pushAkt: radnja radnika → svima koji vide Aktivnosti radnika, administratorima te grupe i primatelju narudžbe.
   pushU: obavijest određenim korisnicima (radniku odluka, poruka, obrađena narudžba…; administratoru proslijeđena narudžba). */
const pushSubj=()=>'mailto:'+(String((db.smtp||{}).from||'').match(/[^<\s]+@[^>\s]+/)||['obavijesti@tid-intel.hr'])[0];
async function pushTo(list,data){for(const s of list){const st=await Push.send(db.vapid,s,data,pushSubj());if(st===404||st===410){db.push=db.push.filter(x=>x!==s);save()}}}
const pushUser=s=>{const u=db.users.find(x=>x.id===s.uid);return u&&!u.deleted&&!u.disabled?u:null};
function pushAkt(a,x){const hm=new Date(a.ts).toLocaleTimeString('hr-HR',{hour:'2-digit',minute:'2-digit'}),d={title:a.name+': '+a.t,body:(a.d?a.d+'\n':'')+'Vrijeme: '+hm,tag:'akt'+a.id};
  const ak=[],gr=[];(db.push||[]).forEach(s=>{const u=s.uid!==a.uid&&pushUser(s);if(!u)return;
    if(can(u,'ak')){if(!a.login||s.prijava)ak.push(s)}else if(!a.login&&((x.g&&can(u,x.g))||x.to===u.id))gr.push(s)});
  if(ak.length)pushTo(ak,{...d,url:'/#'+(a.h||'akt')}).catch(e=>console.error(e));
  if(gr.length)pushTo(gr,{...d,url:'/'+(a.h?'#'+a.h:'')}).catch(e=>console.error(e))}
function pushU(ids,title,body,url){ids=[].concat(ids);const l=(db.push||[]).filter(s=>ids.includes(s.uid)&&pushUser(s));
  if(l.length)pushTo(l,{title,body:String(body||'').slice(0,400),tag:'n'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),url:url||'/'}).catch(e=>console.error(e))}
/* svaka obavijest koju radnik dobije u aplikaciji (core.notify) stiže i kao push */
Core.onNotify=(uid,text)=>pushU(uid,'TiDy Connect: obavijest',text,'/#pt');
R('GET','/api/push/key',1,c=>c.send(200,{key:db.vapid.pub}));
R('POST','/api/push/sub',1,c=>{const s=c.b.sub||{},ep=String(s.endpoint||''),k=s.keys||{};
  if(!/^https:\/\//.test(ep)||ep.length>1000||!k.p256dh||!k.auth)return c.send(400,{e:'Neispravna pretplata preglednika.'});
  db.push=db.push.filter(x=>x.endpoint!==ep);db.push.push({uid:c.u.id,endpoint:ep,keys:{p256dh:String(k.p256dh).slice(0,200),auth:String(k.auth).slice(0,100)},prijava:c.b.prijava!==false,ts:Date.now()});save();c.send(200,{ok:1})});
R('POST','/api/push/unsub',1,c=>{const ep=String(c.b.endpoint||'');db.push=db.push.filter(x=>!(x.endpoint===ep&&x.uid===c.u.id));save();c.send(200,{ok:1})});
R('POST','/api/push/test',1,async c=>{const l=db.push.filter(x=>x.uid===c.u.id&&x.endpoint===String(c.b.endpoint||''));if(!l.length)return c.send(400,{e:'Na ovom uređaju push obavijesti nisu uključene.'});
  await pushTo(l,{title:'TiDy Connect: probna obavijest',body:'Push obavijesti rade i kad je aplikacija zatvorena.',tag:'akt-test',url:can(c.u,'ak')?'/#akt':'/'});c.send(200,{ok:1})});
R('GET','/api/aktivnost','ak',c=>{const s=c.q.b===BOOT?+c.q.s||0:0;c.send(200,{boot:BOOT,seq:aktSeq,list:akt.filter(a=>a.id>s)})});
R('POST','/api/login',0,c=>{
  const un=String(c.b.username||'').trim().toLowerCase(),key=c.ip+'|'+un,f=fails[key];
  if(f&&f.n>=5&&Date.now()<f.until)return c.send(429,{e:'Previše pogrešnih pokušaja. Pokušajte ponovno za 15 minuta.'});
  const u=db.users.find(x=>x.username===un);
  if(!u||!u.salt||hash(String(c.b.password||''),u.salt)!==u.hash){const x=fails[key]=(f&&Date.now()<f.until)?f:{n:0};x.n++;x.until=Date.now()+9e5;return c.send(401,{e:'Pogrešno korisničko ime ili lozinka.'})}
  delete fails[key];
  if(u.disabled||u.deleted)return c.send(403,{e:'Račun je onemogućen. Obratite se administratoru.'});
  c.send(200,{ok:1},{'Set-Cookie':'t='+sign(u.id)+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000'});
});
R('POST','/api/logout',0,c=>c.send(200,{ok:1},{'Set-Cookie':'t=; HttpOnly; Path=/; Max-Age=0'}));
R('GET','/api/me',1,c=>{glTick();c.send(200,{glas:Glas.zaKorisnika(c.u),id:c.u.id,name:c.u.name,role:c.u.role,prava:pravaOf(c.u),nau:!!c.u.nau,sites:db.sites,meals:db.meals,vrste:core.vrsteOf(c.u)})});
R('GET','/api/data',1,c=>{const a=c.u.role==='admin'||(!!c.q.adm&&can(c.u,'ev'));
  c.send(200,{entries:db.entries.filter(e=>a||e.uid===c.u.id).map(e=>({...e,vrsta:e.vrsta||'Redovan rad',name:core.nameOf(e.uid)})),closed:db.closed.filter(k=>a||k.startsWith(c.u.id+'|')),
    requests:db.requests.filter(r=>a?!r.adel:r.uid===c.u.id).map(r=>({...r,name:core.nameOf(r.uid)})),slreq:db.slreq.filter(q=>a?!q.adel:q.uid===c.u.id).map(q=>({...q,name:core.nameOf(q.uid)})),bezUnosa:db.bezUnosa.filter(x=>a||x.uid===c.u.id).map(x=>({...x,name:core.nameOf(x.uid)})),prijenos:core.prMap(a?db.users.filter(u=>u.role==='user').map(u=>u.id):[c.u.id],todayStr()),prOut:core.prOutMap(a?db.users.filter(u=>u.role==='user').map(u=>u.id):[c.u.id]),
    gorq:db.gorq.filter(q=>a?!q.adel:q.uid===c.u.id).map(q=>({...q,name:core.nameOf(q.uid)})),obav:a?[]:db.obav.filter(o=>o.uid===c.u.id&&!o.read&&(!o.until||o.until>=todayStr())),
    sitereq:db.sitereq.filter(r=>a?!r.adel:r.uid===c.u.id).map(r=>({...r,name:core.nameOf(r.uid)})),siteNews:a?[]:db.siteNews.filter(n=>n.ts>(c.u.siteSeen||0)).map(n=>n.site),
    poruke:a?db.poruke.slice().sort((x,y)=>y.ts-x.ts).map(p=>({...p,fromName:core.nameOf(p.from),toNames:Object.fromEntries(p.to.map(id=>[id,core.nameOf(id)]))})):db.poruke.filter(p=>p.to.includes(c.u.id)&&!p.reads[c.u.id]).map(p=>({id:p.id,text:p.text,ts:p.ts,files:p.files||[],fromName:core.nameOf(p.from)})),
    svOtv:core.svOtvoreni(c.u.id),alZn:core.alZnW(c.u.id),go:a?null:core.goStats(c.u.id,new Date().getFullYear()),godatumi:a?[]:[...core.goDates(c.u.id)],rev})});
/* ===== NAJBOLJI DJELATNIK – TAJNO GLASANJE =====
   Ruta glasa namjerno nije u AKT (Aktivnosti/push) i ništa ne ispisuje u konzolu: odabir se nigdje ne zapisuje osim kao +1 u zbroju kandidata. */
/* objava pobjednika: svima poruka (radnicima i u aplikaciji, kao obavijest) i push; samo ime, bez poretka i broja glasova */
function glObjava(){const g=db.glas;if(!g.obj)return;const t=g.naziv+': '+g.obj.pob.map(id=>core.nameOf(id)).join(', ')+'. Čestitamo!',d=new Date(Date.now()+7*864e5),until=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
  db.users.filter(u=>!u.deleted&&!u.disabled).forEach(u=>{if(u.role==='user')db.obav.push({id:crypto.randomBytes(8).toString('hex'),uid:u.id,text:t,ts:Date.now(),read:false,until});pushU(u.id,g.naziv,t,'/#gl')});save()}
/* izjednačenje nakon roka: administratorima jednom po krugu push da pokrenu novi krug */
const glTick=()=>{const r=Glas.tick(Date.now()),g=db.glas;if(r)save();if(r===2)glObjava();
  if(g.st==='zatvoreno'&&!g.obj&&g.tieJav!==g.krug&&Glas.vodeci().length>1){g.tieJav=g.krug;save();pushU(db.users.filter(u=>u.role==='admin'&&!u.deleted&&!u.disabled).map(u=>u.id),g.naziv,'Rezultat je izjednačen. Pokrenite novi krug glasanja.','/#agl')}};
setInterval(glTick,3e4);
R('POST','/api/glas',1,c=>{const e=Glas.glasaj(c.u,c.b.kid,Date.now());if(e)return c.send(400,{e});save();c.send(200,{ok:1})});
R('GET','/api/glas/admin',2,c=>{glTick();c.send(200,Glas.zaAdmina())});
R('PUT','/api/glas/admin',2,c=>{const e=Glas.postavke(c.b);if(e)return c.send(400,{e});save();c.send(200,{ok:1})});
R('POST','/api/glas/admin/:akcija',2,c=>{const a=c.p[0],now=Date.now(),g=db.glas;
  const e=a==='otvori'?Glas.otvori(now):a==='zatvori'?Glas.zatvori():a==='objavi'?Glas.objavi(now,c.b.da!==false):a==='krug'?Glas.noviKrug(now,c.b.rok):'Nepoznata radnja.';if(e)return c.send(400,{e});save();c.send(200,{ok:1});
  const rokT=()=>{const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(g.rok);return m?m[3]+'.'+m[2]+'.'+m[1]+'. u '+m[4]:''};
  if(a==='otvori'||a==='krug')pushU(db.users.filter(Glas.smije).filter(u=>!db.glasali.includes(u.id)).map(u=>u.id),g.naziv,(a==='krug'?g.krug+'. krug: izjednačeni kandidati. ':'')+'Glasanje je otvoreno do '+rokT()+'. Glas je tajan.','/#gl');
  if(a==='objavi'&&g.obj)glObjava()});
R('GET','/api/rev',1,c=>c.send(200,{rev}));
function linkSl(e){db.slreq.forEach(q=>{if(q.entryId===e.id)q.entryId=null});if(e.vrsta!=='Slobodan dan')return;
  const m=e.date.slice(0,7),mine=db.entries.filter(x=>x.uid===e.uid&&x!==e);
  if(core.stanje(e.uid,m)+core.bank(mine,m,0)-core.bank(mine.concat([e]),m,0)<8){const ap=core.approval(e.uid,e.date,null);if(ap)ap.entryId=e.id}}
R('POST','/api/entries',1,c=>{if(noAdm(c))return;const er=check(c.u,c.b);if(er)return c.send(400,{e:er});
  const e={id:crypto.randomUUID(),uid:c.u.id,...rec(c.b),ts:Date.now()};db.entries.push(e);linkSl(e);save();c.send(200,e)});
R('PUT','/api/entries/:id',1,c=>{if(noAdm(c))return;const e=db.entries.find(x=>x.id===c.p[0]&&x.uid===c.u.id);if(!e)return c.send(404,{e:'Unos nije pronađen.'});
  if(db.closed.includes(c.u.id+'|'+e.date.slice(0,7)))return c.send(400,{e:'Taj je mjesec završen.'});
  const er=check(c.u,c.b,e.id);if(er)return c.send(400,{e:er});const d0=e.date,m0=e.meal;Object.assign(e,rec(c.b));core.mealFix(e.uid,d0,m0);linkSl(e);save();c.send(200,e)});
R('DELETE','/api/entries/:id',1,c=>{if(noAdm(c))return;const i=db.entries.findIndex(x=>x.id===c.p[0]&&x.uid===c.u.id);if(i<0)return c.send(404,{e:'Unos nije pronađen.'});
  if(db.closed.includes(c.u.id+'|'+db.entries[i].date.slice(0,7)))return c.send(400,{e:'Taj je mjesec završen.'});
  {const e0=db.entries[i],m=e0.date.slice(0,7),mine=db.entries.filter(x=>x.uid===c.u.id),bef=core.stanje(c.u.id,m,mine),aft=bef+core.bank(mine.filter(x=>x!==e0),m,0)-core.bank(mine,m,0);if(aft<0&&aft<bef)return c.send(400,{e:'Brisanje nije moguće jer je slobodan dan već iskorišten, pa bi Sati za slobodan dan postali negativni.'})}
  db.slreq.forEach(q=>{if(q.entryId===db.entries[i].id)q.entryId=null});const[e1]=db.entries.splice(i,1);core.mealFix(e1.uid,e1.date,e1.meal);save();c.send(200,{ok:1})});
R('POST','/api/slreq',1,c=>{if(noAdm(c)||noNau(c))return;const d=String(c.b.date||''),m=d.slice(0,7);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return c.send(400,{e:'Odaberite datum slobodnog dana.'});
  if(db.closed.includes(c.u.id+'|'+m))return c.send(400,{e:'Taj je mjesec završen.'});
  if(core.stanje(c.u.id,m)>=8)return c.send(400,{e:'Imate barem 8 sati za slobodan dan, zahtjev nije potreban.'});
  if(db.slreq.some(q=>q.uid===c.u.id&&q.date===d&&(q.status==='open'||(q.status==='approved'&&!q.entryId))))return c.send(400,{e:'Za taj datum već postoji zahtjev.'});
  db.slreq.push({id:crypto.randomUUID(),uid:c.u.id,date:d,reason:String(c.b.reason||'').trim().slice(0,200),ts:Date.now(),status:'open',entryId:null});save();c.send(200,{ok:1})});
R('POST','/api/slreq/:id/decide','sl',c=>{const q=db.slreq.find(x=>x.id===c.p[0]);if(!q||q.status!=='open')return c.send(404,{e:'Zahtjev nije pronađen ili je već riješen.'});
  q.status=c.b.approve?'approved':'rejected';q.note=String(c.b.note||'').trim().slice(0,200);q.decided=Date.now();q.decidedBy=c.u.id;save();c.send(200,{ok:1});
  pushU(q.uid,'Zahtjev za slobodan dan '+(c.b.approve?'prihvaćen':'odbijen'),aktD(q.date)+(q.note?' ('+q.note+')':''),'/#pt')});
R('POST','/api/bezunosa','iz',c=>{const r=core.buGrupa(c.u.id,c.b);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,r)});
R('DELETE','/api/bezunosa/:id','iz',c=>{const e=core.buDelete(c.p[0]);if(e)return c.send(400,{e});save();c.send(200,{ok:1})});
R('PUT','/api/prijenos','iz',c=>{const u=db.users.find(x=>x.id===c.b.uid&&x.role==='user'&&!x.deleted),v=parseFloat(String(c.b.value).replace(',','.'));
  if(!u)return c.send(404,{e:'Radnik nije pronađen.'});if(!valid(c.b.month))return c.send(400,{e:'Neispravan mjesec.'});
  const k=u.id+'|'+c.b.month;
  /* kind 'out': prijenos u sljedeći mjesec; prazno = opet automatski (višak sati za slobodan dan) */
  if(c.b.kind==='out'){if(c.b.value===''||c.b.value===null||c.b.value===undefined){delete db.prijenosOut[k];delete db.prijenosOutTs[k];save();return c.send(200,{ok:1})}
    if(!isFinite(v)||Math.abs(v)>1000)return c.send(400,{e:'Unesite broj sati (može biti negativan).'});db.prijenosOut[k]=Math.round(v*100)/100;db.prijenosOutTs[k]=Date.now();save();return c.send(200,{ok:1})}
  /* prazno = automatski (prijenos u sljedeći mjesec prošlog mjeseca); broj, i 0, = ručno */
  if(c.b.value===''||c.b.value===null||c.b.value===undefined){delete db.prijenos[k];save();return c.send(200,{ok:1})}
  if(!isFinite(v)||Math.abs(v)>1000)return c.send(400,{e:'Unesite broj sati (može biti negativan).'});
  db.prijenos[k]=Math.round(v*100)/100;save();c.send(200,{ok:1})});
const dd=core.dfmt,span=q=>q.dates.length===1?dd(q.dates[0]):dd(q.dates[0])+' – '+dd(q.dates[q.dates.length-1]);
R('POST','/api/gorq',1,c=>{if(noAdm(c)||noNau(c))return;const dates=core.rangeDates(String(c.b.from||''),c.b.to?String(c.b.to):'');
  if(!dates)return c.send(400,{e:'Neispravan raspon datuma (najviše 92 dana).'});if(!dates.length)return c.send(400,{e:'Odabrani datumi nisu radni dani.'});
  if(dates.some(d=>db.closed.includes(c.u.id+'|'+d.slice(0,7))))return c.send(400,{e:'Neki od dana nalaze se u završenom mjesecu.'});
  const taken=new Set(db.gorq.filter(q=>q.uid===c.u.id&&(q.status==='open'||q.status==='approved')).flatMap(q=>q.dates));
  if(dates.some(d=>taken.has(d)))return c.send(400,{e:'Za neke od tih dana već postoji zahtjev ili odobrenje.'});
  db.gorq.push({id:crypto.randomUUID(),uid:c.u.id,dates,reason:String(c.b.reason||'').trim().slice(0,200),ts:Date.now(),status:'open',source:'zahtjev'});save();c.send(200,{ok:1,dana:dates.length})});
R('POST','/api/gorq/:id/decide','go',c=>{const q=db.gorq.find(x=>x.id===c.p[0]);if(!q||q.status!=='open')return c.send(404,{e:'Zahtjev nije pronađen ili je već riješen.'});
  q.status=c.b.approve?'approved':'rejected';q.note=String(c.b.note||'').trim().slice(0,200);q.decided=Date.now();q.decidedBy=c.u.id;
  core.notify(q.uid,c.b.approve?'Zahtjev za godišnji odmor prihvaćen: '+span(q)+' ('+q.dates.length+' dana). Opcija Godišnji odmor otključana je za te dane.':'Zahtjev za godišnji odmor odbijen: '+span(q)+(q.note?' ('+q.note+')':'')+'.',q.dates[q.dates.length-1]);save();c.send(200,{ok:1})});
R('POST','/api/gorq/grupa','go',c=>{const dates=core.rangeDates(String(c.b.from||''),c.b.to?String(c.b.to):'');
  if(!dates)return c.send(400,{e:'Neispravan raspon datuma (najviše 92 dana).'});if(!dates.length)return c.send(400,{e:'Odabrani datumi nisu radni dani.'});
  const ids=[...new Set(Array.isArray(c.b.uids)?c.b.uids:[])].filter(id=>db.users.some(u=>u.id===id&&u.role==='user'&&!u.disabled&&!u.deleted));
  if(!ids.length)return c.send(400,{e:'Odaberite barem jednog radnika.'});
  ids.forEach(id=>{const q={id:crypto.randomUUID(),uid:id,dates,reason:String(c.b.note||'').trim().slice(0,200),ts:Date.now(),status:'approved',source:'admin',decided:Date.now(),decidedBy:c.u.id,note:''};db.gorq.push(q);
    core.notify(id,'Administrator vam je odobrio godišnji odmor: '+span(q)+' ('+dates.length+' dana). Opcija Godišnji odmor otključana je za te dane.',dates[dates.length-1])});
  save();c.send(200,{ok:1,radnika:ids.length,dana:dates.length})});
R('GET','/api/godisnji','go',c=>{const y=parseInt(c.q.year)||new Date().getFullYear();c.send(200,db.users.filter(u=>u.role==='user'&&!u.deleted).map(u=>({uid:u.id,name:u.name,...core.goStats(u.id,y)})).sort((a,b)=>a.name.localeCompare(b.name,'hr')))});
R('PUT','/api/godisnji','go',c=>{const u=db.users.find(x=>x.id===c.b.uid&&x.role==='user'&&!x.deleted),y=parseInt(c.b.year),uk=parseFloat(String(c.b.ukupno).replace(',','.')),po=parseFloat(String(c.b.pocetno).replace(',','.'));
  if(!u)return c.send(404,{e:'Radnik nije pronađen.'});if(!(y>=2000&&y<=2100))return c.send(400,{e:'Neispravna godina.'});
  if(!(uk>=0&&uk<=366)||!(po>=0&&po<=366))return c.send(400,{e:'Unesite broj dana između 0 i 366.'});
  db.godisnji[u.id+'|'+y]={ukupno:uk,pocetno:po};save();c.send(200,{ok:1})});
R('POST','/api/seen',1,c=>{if(c.u.role!=='user')return c.send(403,{e:'Samo za radnike.'});for(const q of db.slreq.concat(db.gorq,db.requests))if(q.uid===c.u.id&&q.status!=='open'&&!q.seen)q.seen=Date.now();save();c.send(200,{ok:1})});
function chg(kind){return c=>{
  const q=(kind==='sl'?db.slreq:kind==='go'?db.gorq:db.requests).find(x=>x.id===c.p[0]);
  if(!q||q.status==='open')return c.send(404,{e:'Zahtjev nije pronađen ili još nije riješen.'});
  const ap=!!c.b.approve,now=ap?'approved':'rejected';
  if(q.status===now)return c.send(400,{e:'Zahtjev već ima tu odluku.'});
  /* odluka se ne može mijenjati nakon datuma događaja (za godišnji odmor nakon prvog dana) */
  {const ev=kind==='sl'?q.date:kind==='go'?q.dates[0]:'';if(ev&&todayStr()>ev)return c.send(400,{e:'Datum na koji se zahtjev odnosi ('+core.dfmt(ev)+') je prošao, pa se odluka više ne može mijenjati.'})}
  const note=String(c.b.note||'').trim().slice(0,200);let txt;
  if(kind==='sl'){
    if(!ap&&q.entryId)return c.send(400,{e:'Radnik je već iskoristio taj slobodan dan, odluka se ne može promijeniti.'});
    txt='Zahtjev za slobodan dan ('+core.dfmt(q.date)+')';
  }else if(kind==='go'){
    if(!ap&&db.entries.some(e=>e.uid===q.uid&&e.vrsta==='Godišnji odmor'&&q.dates.includes(e.date)))return c.send(400,{e:'Radnik je već upisao godišnji odmor za neke od tih dana, odluka se ne može promijeniti.'});
    if(ap){const taken=new Set(db.gorq.filter(x=>x!==q&&x.uid===q.uid&&x.status==='approved').flatMap(x=>x.dates));if(q.dates.some(d=>taken.has(d)))return c.send(400,{e:'Za neke od tih dana već postoji odobrenje.'})}
    txt='Zahtjev za godišnji odmor ('+span(q)+')';
  }else{
    const k=q.uid+'|'+q.month;
    if(ap)db.closed=db.closed.filter(x=>x!==k);else if(!db.closed.includes(k))db.closed.push(k);
    txt='Zahtjev za ponovno otvaranje mjeseca '+q.month;
  }
  q.status=now;q.note=note;q.decided=Date.now();q.decidedBy=c.u.id;q.changed=Date.now();delete q.seen;
  core.notify(q.uid,'Administrator je izmijenio odluku. '+txt+': '+(ap?'PRIHVAĆEN':'ODBIJEN')+(note?' ('+note+')':'')+'.',kind==='sl'?q.date:kind==='go'?q.dates[q.dates.length-1]:todayStr());
  save();c.send(200,{ok:1})}}
R('POST','/api/slreq/:id/change',['sl','zh'],chg('sl'));R('POST','/api/gorq/:id/change',['go','zh'],chg('go'));R('POST','/api/requests/:id/change',['iz','zh'],chg('mj'));
R('DELETE','/api/slreq/:id',1,c=>wd(c,'slreq'));R('DELETE','/api/gorq/:id',1,c=>wd(c,'gorq'));R('DELETE','/api/requests/:id',1,c=>wd(c,'requests'));
/* administrator briše ODBIJENI zahtjev (nestaje i radniku); prihvaćeni i otvoreni se ne brišu */
R('DELETE','/api/zahtjev/:k/:id',1,c=>{const m={sl:['slreq','sl'],go:['gorq','go'],mj:['requests','iz'],gr:['sitereq','gr']}[c.p[0]];if(!m)return c.send(404,{e:'Nepoznata vrsta zahtjeva.'});
  if(!can(c.u,m[1]))return c.send(403,{e:'Nemate pravo.'});const i=db[m[0]].findIndex(x=>x.id===c.p[1]);if(i<0)return c.send(404,{e:'Zahtjev nije pronađen.'});
  if(db[m[0]][i].status!=='rejected')return c.send(400,{e:'Brisati se mogu samo odbijeni zahtjevi.'});db[m[0]][i].adel={ts:Date.now(),by:c.u.id};zhSweep();save();c.send(200,{ok:1})});
/* Obrisani odbijeni zahtjev (adel) nestaje samo kod administratora; radnik ga vidi do datuma zahtjeva (core.zhDo), zatim se trajno briše */
const zhSweep=()=>{const t=todayStr();let n=0;for(const k of ['slreq','gorq','requests','sitereq']){const l=db[k].filter(q=>!(q.adel&&core.zhDo(k,q)<t));n+=db[k].length-l.length;db[k]=l}return n};
if(zhSweep())save();setInterval(()=>{if(zhSweep())save()},6*36e5);
function wd(c,k){if(c.u.role!=='user')return c.send(403,{e:'Samo za radnike.'});const i=db[k].findIndex(x=>x.id===c.p[0]&&x.uid===c.u.id);
  if(i<0)return c.send(404,{e:'Zahtjev nije pronađen.'});if(db[k][i].status!=='open')return c.send(400,{e:'Zahtjev je već riješen i ne može se povući.'});
  db[k].splice(i,1);save();c.send(200,{ok:1})}
/* Poruke administratora: pojedinačno, odabranima ili svima; radnik ih vidi na početnoj dok ne potvrdi čitanje */
/* PRIVICI OBAVIJESTI: fotografija (smanjena u pregledniku) ili dokument do 10 MB, najviše 5 po poruci; čuvaju se dok se poruka ne obriše */
const PRD=path.join(DIR,'poruke');fs.mkdirSync(PRD,{recursive:true});
const PR_EXT={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',pdf:'application/pdf',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
const prOk=f=>/^pp-[a-z0-9]+-[0-9a-f]{16}\.(jpg|jpeg|png|pdf|docx?|xlsx?)$/.test(f),prKey=id=>String(id).replace(/[^a-z0-9]/gi,'').toLowerCase().slice(0,12)||'x';
const prMagic=(b,x)=>x==='jpg'||x==='jpeg'?b[0]===0xFF&&b[1]===0xD8:x==='png'?b.slice(0,4).toString('hex')==='89504e47':x==='pdf'?b.slice(0,4).toString()==='%PDF':x==='docx'||x==='xlsx'?b.slice(0,2).toString()==='PK':b.slice(0,4).toString('hex')==='d0cf11e0';
const prSweep=()=>{try{const used=new Set();db.poruke.forEach(p=>(p.files||[]).forEach(x=>used.add(x.f)));fs.readdirSync(PRD).forEach(f=>{const p=path.join(PRD,f);if(!used.has(f)&&Date.now()-fs.statSync(p).mtimeMs>864e5)try{fs.unlinkSync(p)}catch(e){}})}catch(e){console.error(e)}};
prSweep();setInterval(prSweep,6*36e5);
R('POST','/api/poruke/prilog','po',c=>{const nm=String(c.b.name||'').trim().slice(0,120)||'privitak',x=(/\.([a-z0-9]+)$/i.exec(nm)||[])[1],ext=x&&x.toLowerCase(),m=/^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(String(c.b.data||''));
  if(!ext||!PR_EXT[ext])return c.send(400,{e:'Dopuštene su fotografije (JPG, PNG) te PDF, Word i Excel dokumenti.'});
  const buf=m&&Buffer.from(m[1],'base64');if(!buf||buf.length<8)return c.send(400,{e:'Neispravna datoteka.'});
  if(buf.length>10*1024*1024)return c.send(400,{e:'Datoteka je veća od 10 MB.'});if(!prMagic(buf,ext))return c.send(400,{e:'Sadržaj datoteke ne odgovara vrsti „.'+ext+'”.'});
  const f='pp-'+prKey(c.u.id)+'-'+crypto.randomBytes(8).toString('hex')+'.'+ext;fs.writeFileSync(path.join(PRD,f),buf);c.send(200,{f,name:nm,size:buf.length})});
R('GET','/api/poruke/prilog/:f',1,c=>{const f=c.p[0],p=db.poruke.find(x=>(x.files||[]).some(y=>y.f===f));
  if(!prOk(f)||!fs.existsSync(path.join(PRD,f)))return c.send(404,{e:'Privitak nije pronađen.'});
  if(!can(c.u,'po')&&!(p&&p.to.includes(c.u.id)))return c.send(403,{e:'Nemate pristup.'});
  const ext=f.split('.').pop(),nm=p?p.files.find(y=>y.f===f).name:f,img=/^image\//.test(PR_EXT[ext]);
  c.raw(200,fs.readFileSync(path.join(PRD,f)),{'Content-Type':PR_EXT[ext],'Cache-Control':'private, max-age=31536000',...(!img||c.q.dl?{'Content-Disposition':"attachment; filename=\""+nm.normalize('NFD').replace(/[^\x20-\x7e]/g,'').replace(/"/g,'')+"\"; filename*=UTF-8''"+encodeURIComponent(nm)}:{})})});
R('POST','/api/poruke','po',c=>{const t=String(c.b.text||'').trim().slice(0,2000);
  const fl=(Array.isArray(c.b.files)?c.b.files:[]).slice(0,6).map(x=>({f:String(x&&x.f||''),name:String(x&&x.name||'').trim().slice(0,120)||'privitak'}));
  if(fl.length>5)return c.send(400,{e:'Najviše 5 privitaka po poruci.'});
  if(fl.some(x=>!prOk(x.f)||!x.f.startsWith('pp-'+prKey(c.u.id)+'-')||!fs.existsSync(path.join(PRD,x.f))))return c.send(400,{e:'Privitak nije pronađen. Dodajte ga ponovno.'});
  fl.forEach(x=>x.size=fs.statSync(path.join(PRD,x.f)).size);
  if(!t&&!fl.length)return c.send(400,{e:'Upišite tekst poruke.'});
  const act=db.users.filter(u=>u.role==='user'&&!u.deleted&&!u.disabled).map(u=>u.id);
  const to=c.b.all?act:[...new Set(Array.isArray(c.b.uids)?c.b.uids:[])].filter(id=>act.includes(id));
  if(!to.length)return c.send(400,{e:'Odaberite barem jednog radnika.'});
  const pid=crypto.randomUUID();db.poruke.push({id:pid,from:c.u.id,text:t,ts:Date.now(),to,all:!!c.b.all,reads:{},files:fl});save();c.send(200,{ok:1,n:to.length});
  pushU(to,'Nova poruka: '+c.u.name,(t||'')+(fl.length?(t?' ':'')+'📎 '+fl.length+(fl.length===1?' privitak':' privitka'):''),'/#po-'+pid)});
R('POST','/api/poruke/:id/read',1,c=>{const p=db.poruke.find(x=>x.id===c.p[0]&&x.to.includes(c.u.id));if(!p)return c.send(404,{e:'Poruka nije pronađena.'});
  if(!p.reads[c.u.id])p.reads[c.u.id]=Date.now();save();c.send(200,{ok:1})});
R('DELETE','/api/poruke/:id','po',c=>{const i=db.poruke.findIndex(x=>x.id===c.p[0]);if(i<0)return c.send(404,{e:'Poruka nije pronađena.'});const[p0]=db.poruke.splice(i,1);save();(p0.files||[]).forEach(x=>{try{fs.unlinkSync(path.join(PRD,x.f))}catch(e){}});c.send(200,{ok:1})});
/* Pošta radnika (gumb s pismom) */
R('GET','/api/inbox',1,c=>c.send(200,core.inbox(c.u.id)));
R('DELETE','/api/inbox/:k/:id',1,c=>{if(!core.inboxHide(c.u.id,c.p[0],c.p[1]))return c.send(404,{e:'Stavka nije pronađena.'});save();c.send(200,{ok:1})});
/* OTPREMNICE: radnik fotografira i šalje. Fotografija ide zasebnim zahtjevom (smanjena u pregledniku, < 1 MB) i sprema se kao
   datoteka u data/otpremnice, a zapis otpremnice s popisom datoteka u bazu. */
const OTP=path.join(DIR,'otpremnice');fs.mkdirSync(OTP,{recursive:true});
const otpPath=f=>path.join(OTP,f);
R('POST','/api/otpremnice/foto',1,c=>{if(noOtp(c)||noNau(c))return;const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(c.b.data||''));
  const buf=m&&Buffer.from(m[1],'base64');if(!buf||buf.length<500||buf[0]!==0xFF||buf[1]!==0xD8)return c.send(400,{e:'Neispravna fotografija.'});
  const f='u-'+core.otpKey(c.u.id)+'-'+crypto.randomBytes(8).toString('hex')+'.jpg';fs.writeFileSync(otpPath(f),buf);c.send(200,{f})});
R('POST','/api/otpremnice',1,c=>{if(noOtp(c)||noNau(c))return;const o=core.otpCheck(c.u,c.b,f=>fs.existsSync(otpPath(f)));if(typeof o==='string')return c.send(400,{e:o});
  db.otpremnice.push(o);save();c.send(200,{ok:1})});
const ymdOk=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'');
R('GET','/api/otpremnice',1,c=>{const adm=can(c.u,'ot')&&(c.u.role==='admin'||!!c.q.adm);c.send(200,{list:core.otpList(c.u,ymdOk(c.q.od)?c.q.od:'',ymdOk(c.q.do)?c.q.do:'',adm),sites:adm?core.otpSitesAll():[]})});
R('PUT','/api/otpremnice/:id/site','ot',c=>{const r=core.otpSetSite(c.u,c.p[0],String(c.b.f||''),c.b.site);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
R('POST','/api/otpremnice/:id/pitanje','ot',c=>{const r=core.otpAsk(c.u,c.p[0],String(c.b.f||''),c.b.text);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
R('POST','/api/otpremnice/:id/odgovor',1,c=>{const r=core.otpAnswer(c.u,c.p[0],String(c.b.pid||''),c.b.text);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
R('GET','/api/otpremnice/foto/:f',1,c=>{const f=c.p[0];if(!core.otpName(f)||!fs.existsSync(otpPath(f)))return c.send(404,{e:'Fotografija nije pronađena.'});
  if(!can(c.u,'ot')&&!core.otpOwn(c.u.id,f)&&!core.alFoto(f))return c.send(403,{e:'Nemate pristup.'});
  const o=db.otpremnice.find(x=>x.files.includes(f)),nm=core.alFoto(f)&&!o?'alat-'+f.slice(0,-4):'otpremnica-'+(o?o.date+'-'+o.site.replace(/[^\w\u00C0-\u024F-]+/g,'_')+'-'+(o.files.indexOf(f)+1):f.slice(0,-4))+'.jpg';
  c.raw(200,fs.readFileSync(otpPath(f)),{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=31536000',...(c.q.dl?{'Content-Disposition':"attachment; filename=\"otpremnica.jpg\"; filename*=UTF-8''"+encodeURIComponent(nm)}:{})})});
R('DELETE','/api/otpremnice/:id',1,c=>{const r=core.otpDelete(c.u,c.p[0],can(c.u,'ot'));if(typeof r==='string')return c.send(400,{e:r});
  r.forEach(f=>{try{fs.unlinkSync(otpPath(f))}catch(e){}});save();c.send(200,{ok:1})});
/* poslane fotografije koje nisu postale dio otpremnice (prekinuto slanje) brišu se nakon 2 dana */
const otpSweep=()=>{try{const old=core.otpExpire(Date.now());if(old.length){old.forEach(f=>{try{fs.unlinkSync(otpPath(f))}catch(e){}});save();console.log('Obrisane otpremnice starije od '+core.OTP_DANA+' dana, fotografija: '+old.length)}}catch(e){console.error(e)}
  try{const used=new Set(db.otpremnice.flatMap(o=>o.files).concat(core.svFiles(),core.alFiles()));fs.readdirSync(OTP).forEach(f=>{const p=otpPath(f);if(core.otpName(f)&&!used.has(f)&&Date.now()-fs.statSync(p).mtimeMs>2*864e5)fs.unlinkSync(p)})}catch(e){console.error(e)}};
otpSweep();setInterval(otpSweep,6*36e5);
R('POST','/api/obav/read',1,c=>{db.obav.forEach(o=>{if(o.uid===c.u.id)o.read=true});db.gorq.forEach(q=>{if(q.uid===c.u.id&&q.source==='admin'&&!q.seen)q.seen=Date.now()});save();c.send(200,{ok:1})});
R('POST','/api/close',1,c=>{if(noAdm(c))return;if(!valid(c.b.month))return c.send(400,{e:'Neispravan mjesec.'});
  const md=core.missingDays(c.u.id,c.b.month);if(md.length)return c.send(400,{e:'Unos se ne može završiti. Nedostaje unos za: '+md.map(d=>d.slice(8,10)+'.'+d.slice(5,7)+'.').join(', ')+'.'});
  const nm=core.noMealDays(c.u.id,c.b.month);if(nm.length)return c.send(400,{e:'Unos se ne može završiti. Odaberite topli obrok (uz bilo koji unos tog dana) za: '+nm.map(d=>d.slice(8,10)+'.'+d.slice(5,7)+'.').join(', ')+'.'});
  const k=c.u.id+'|'+c.b.month;if(!db.closed.includes(k)){db.closed.push(k);save()}c.send(200,{ok:1})});
R('POST','/api/reopen','iz',c=>{db.closed=db.closed.filter(k=>k!==c.b.uid+'|'+c.b.month);save();c.send(200,{ok:1})});
R('POST','/api/requests',1,c=>{if(noAdm(c))return;const m=String(c.b.month||'');if(!valid(m))return c.send(400,{e:'Neispravan mjesec.'});
  if(!db.closed.includes(c.u.id+'|'+m))return c.send(400,{e:'Taj mjesec nije završen, pa ga možete mijenjati.'});
  if(db.requests.some(r=>r.uid===c.u.id&&r.month===m&&r.status==='open'))return c.send(400,{e:'Zahtjev za taj mjesec već je poslan.'});
  db.requests.push({id:crypto.randomUUID(),uid:c.u.id,month:m,reason:String(c.b.reason||'').trim().slice(0,200),ts:Date.now(),status:'open'});save();c.send(200,{ok:1})});
R('POST','/api/requests/:id/decide','iz',c=>{const r=db.requests.find(x=>x.id===c.p[0]);if(!r||r.status!=='open')return c.send(404,{e:'Zahtjev nije pronađen ili je već riješen.'});
  r.status=c.b.approve?'approved':'rejected';r.note=String(c.b.note||'').trim().slice(0,200);r.decided=Date.now();r.decidedBy=c.u.id;
  if(c.b.approve)db.closed=db.closed.filter(k=>k!==r.uid+'|'+r.month);save();c.send(200,{ok:1});
  pushU(r.uid,'Zahtjev za ponovno otvaranje mjeseca '+(c.b.approve?'prihvaćen':'odbijen'),'Mjesec '+aktM(r.month)+(r.note?' ('+r.note+')':''),'/#pt')});
R('GET','/api/dnevnik',2,c=>{const q={od:ymdOk(c.q.od)?c.q.od:'',do:ymdOk(c.q.do)?c.q.do:'',uid:String(c.q.uid||''),q:String(c.q.q||'').slice(0,100)},L=dn.list(q);c.send(200,{n:L.length,list:L.slice(0,1000),osobe:dn.osobe()})});
R('GET','/api/dnevnik.xlsx',2,c=>{const q={od:ymdOk(c.q.od)?c.q.od:'',do:ymdOk(c.q.do)?c.q.do:'',uid:String(c.q.uid||''),q:String(c.q.q||'').slice(0,100)};c.raw(200,Buffer.from(dn.xlsx(q)),{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="dnevnik-promjena.xlsx"'})});
R('PUT','/api/config',2,c=>{const s=strs(c.b.sites),m=[...new Set(strs(c.b.meals).map(x=>db.meals.includes(x)?x:x.toLocaleUpperCase('hr-HR')))]; /* nove opcije toplog obroka velikim slovima */if(!m.length)return c.send(400,{e:'Mora ostati barem jedna opcija obroka.'});
  /* uklanjanje gradilišta traži potvrdu (koliko unosa ima), da se ne obriše slučajno */
  {const rm=db.sites.filter(x=>!s.includes(x));if(rm.length&&!c.b.potvrda)return c.send(200,{potvrda:rm.map(x=>{const n=db.entries.filter(e=>e.site===x).length;return 'Ukloniti gradilište „'+x+'” s popisa?'+(n?' Na njemu ima '+n+' '+(n%10===1&&n%100!==11?'unos':'unosa')+'.':'')}).join('\n')+' Radnici ga više neće moći odabrati, a postojeći unosi ostaju.'})}
  addNews(s.filter(x=>!db.sites.includes(x)));db.sites=s;db.meals=m;save();c.send(200,{ok:1})});
/* Novo gradilište: radnici ga vide kao obavijest pri prvom otvaranju aplikacije nakon dodavanja */
function addNews(list,bez){const t=Date.now();list.forEach(x=>db.siteNews.push({site:x,ts:t}));if(db.siteNews.length>200)db.siteNews=db.siteNews.slice(-200);
  if(list.length)pushU(db.users.filter(u=>u.role==='user'&&u.id!==bez).map(u=>u.id),list.length===1?'Novo gradilište: '+list[0]:'Nova gradilišta',list.join(', '),'/')}
R('POST','/api/sitenews/seen',1,c=>{c.u.siteSeen=Date.now();save();c.send(200,{ok:1})});
/* ===== NARUČI MATERIJAL =====
   Radnik sastavlja popis materijala za gradilište i šalje ga odabranom primatelju (administrator ili radnik s pravom 'nm').
   Poslana narudžba vidi se u primateljevoj grupi NARUDŽBE MATERIJALA i šalje mu se e-mailom s PDF-om. Neposlana ostaje radniku označena kao nije poslana. */
R('GET','/api/narudzbe/nazivi',1,c=>c.send(200,core.nmNazivi(c.q.q)));
R('GET','/api/narudzbe',1,c=>{const adm=!!c.q.adm&&can(c.u,'nm');c.send(200,{list:core.nmList(c.u,adm,!!c.q.svi),primatelji:core.nmPrimatelji(),jm:Core.NM_JM})});
/* e-mail primatelju narudžbe s PDF-om (pri slanju i pri prosljeđivanju); vraća poruku o grešci ili '' */
async function nmMail(o,subject,text){const a=db.users.find(x=>x.id===o.adminId),v=core.nmView(o);
  if(!a||!a.email)return{mail:'Primatelj nema upisan e-mail, narudžba je vidljiva samo u aplikaciji.'};
  const M=mailer();if(M.err)return{mail:'E-mail nije poslan: '+M.err};
  try{await M.t.sendMail({from:M.from,to:a.email,subject,text,
      attachments:[{filename:'narudzba-materijala-'+o.site.replace(/[^\wÀ-ɏ-]+/g,'_').slice(0,60)+'.pdf',content:Buffer.from(Core.pdf(Core.nmDoc(v)))}]});o.mailTs=Date.now();delete o.mailErr;save();return{mail:'',mailTo:a.email}}
  catch(e){o.mailErr=String(e.message).slice(0,200);save();return{mail:'E-mail nije poslan: '+e.message}}}
R('POST','/api/narudzbe',1,async c=>{if(noAdm(c)||noNau(c))return;const was=c.b.id?db.narudzbe.find(x=>x.id===c.b.id&&x.uid===c.u.id&&x.status==='sent'):null,izm=!!was,isp=!!(was&&was.odb);
  const o=core.nmSave(c.u,c.b);if(typeof o==='string')return c.send(400,{e:o});if(o.status==='sent'&&!izm){o.obr=null;o.fwd=[]}save();
  if(o.status!=='sent')return c.send(200,{ok:1,id:o.id});
  const r=izm?await nmMail(o,(isp?'ISPRAVLJENA':'IZMIJENJENA')+' narudžba materijala za '+o.site,c.u.name+(isp?' je ispravio/la odbijenu narudžbu materijala za '+o.site+' i ponovno je poslao/la. U privitku je nova verzija.':' je izmijenio/la poslanu narudžbu materijala za '+o.site+'. U privitku je nova verzija.')):await nmMail(o,'Narudžba materijala za '+o.site,c.u.name+' Vam šalje narudžbu materijala za '+o.site+'.');
  c.send(200,{ok:1,id:o.id,izm:izm?1:0,isp:isp?1:0,mail:r.mail,mailTo:r.mailTo||''})});
R('POST','/api/narudzbe/:id/obradi','nm',c=>{const o=core.nmObradi(c.u,c.p[0],!!c.b.obr);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1});
  if(c.b.obr)pushU(o.uid,'Narudžba materijala obrađena',o.site+' · obradio: '+c.u.name,'/#nm')});
R('POST','/api/narudzbe/:id/odbij','nm',c=>{const v=c.b.odb!==false,o=core.nmOdbij(c.u,c.p[0],v,c.b.note);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1});
  if(v){const t='Narudžba materijala za '+o.site+' je odbijena'+(o.odb.note?' ('+o.odb.note+')':'')+'. Odbio/la: '+c.u.name+'.';core.notify(o.uid,t,'')}});
R('POST','/api/narudzbe/:id/obrisi','nm',c=>{const o=core.nmObrisi(c.u,c.p[0]);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1});
  pushU(o.uid,'Narudžba materijala obrisana',o.site+' · obrisao: '+c.u.name,'/#nm');if(o.adminId!==c.u.id)pushU(o.adminId,'Narudžba materijala obrisana',o.site+' · naručio: '+core.nameOf(o.uid)+' · obrisao: '+c.u.name,'/#anm')});
R('POST','/api/narudzbe/:id/proslijedi','nm',async c=>{const o=core.nmProslijedi(c.u,c.p[0],String(c.b.to||''));if(typeof o==='string')return c.send(400,{e:o});save();
  const n=core.nameOf(o.uid);if(o.adminId!==c.u.id)pushU(o.adminId,c.u.name+': proslijeđena narudžba materijala',o.site+' · naručio: '+n,'/#anm');const r=await nmMail(o,'Proslijeđena narudžba materijala za '+o.site,c.u.name+' Vam prosljeđuje narudžbu materijala za '+o.site+' (naručio: '+n+').');
  c.send(200,{ok:1,mail:r.mail,mailTo:r.mailTo||'',toName:core.nameOf(o.adminId)})});
/* ===== SERVIS – RADNI NALOZI =====
   Administrator (ili korisnik s pravom 'sv') zadaje radni nalog jednom ili više radnika; radnici dobiju push obavijest.
   Radnik izrađuje zapisnik o izvršenom servisu (s fotografijama), koji stiže onome tko je zadao nalog u aplikaciju i e-mailom s PDF-om. */
R('GET','/api/servisi',1,c=>{const adm=!!c.q.adm&&can(c.u,'sv');c.send(200,{list:core.svList(c.u,adm),radnici:adm?core.svRadnici():[]})});
R('POST','/api/servisi','sv',c=>{const r=core.svSave(c.u,c.b);if(typeof r==='string')return c.send(400,{e:r});const o=r.o;save();c.send(200,{ok:1,id:o.id,broj:o.broj});
  if(r.novi.length)pushU(r.novi,(o.hitno?'HITNO · ':'')+'Novi radni nalog '+o.broj,o.klijent+' · '+o.adresa+(o.rok?' · rok '+core.dfmt(o.rok):''),'/#sv')});
R('POST','/api/servisi/:id/otkazi','sv',c=>{const o=core.svOtkazi(c.u,c.p[0],c.b.note);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1});
  pushU(o.uids,'Radni nalog '+o.broj+' je otkazan',o.klijent+(o.cancel.note?' · '+o.cancel.note:''),'/#sv')});
R('DELETE','/api/servisi/:id','sv',c=>{const r=core.svObrisi(c.u,c.p[0]);if(typeof r==='string')return c.send(400,{e:r});
  const otpU=new Set(db.otpremnice.flatMap(o=>o.files||[]));r.files.filter(f=>!otpU.has(f)).forEach(f=>{try{fs.unlinkSync(otpPath(f))}catch(e){}});save();c.send(200,{ok:1})});
R('POST','/api/servisi/:id/sakrij','sv',c=>{const o=core.svSakrij(c.u,c.p[0],!!c.b.val);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1})});
R('POST','/api/servisi/:id/pregled','sv',c=>{const o=core.svPregled(c.u,c.p[0],!!c.b.val);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1})});
R('POST','/api/servisi/:id/dorada','sv',c=>{const o=core.svDorada(c.u,c.p[0],c.b.note);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1});
  pushU(o.uids,'Radni nalog '+o.broj+' vraćen na doradu',o.dorada[o.dorada.length-1].note,'/#sv')});
/* e-mail s PDF-om onome tko je zadao nalog */
async function svMail(o){const a=db.users.find(x=>x.id===o.by);
  if(!a||!a.email||a.disabled||a.deleted)return{mail:'Tko je zadao nalog nema upisan e-mail, zapisnik je vidljiv u aplikaciji.'};
  const M=mailer();if(M.err)return{mail:'E-mail nije poslan: '+M.err};const v=core.svView(o);
  try{await M.t.sendMail({from:M.from,to:a.email,subject:'Zapisnik o izvršenom servisu '+o.broj+' – '+o.klijent,
      text:v.zap.byName+' je poslao/la zapisnik o izvršenom servisu.\n\nNalog: '+o.broj+'\nNaručitelj: '+o.klijent+'\nAdresa: '+o.adresa+'\nStanje: '+Core.SV_STANJE[o.zap.stanje]+'\n\nZapisnik je u privitku (PDF). Fotografije su u aplikaciji: SERVIS – RADNI NALOZI.',
      attachments:[{filename:'zapisnik-'+o.broj+'.pdf',content:svPdfBuf(v)}]});o.mailTs=Date.now();delete o.mailErr;save();return{mail:'',mailTo:a.email}}
  catch(e){o.mailErr=String(e.message).slice(0,200);save();return{mail:'E-mail nije poslan: '+e.message}}}
const LOGO_PDF=(()=>{try{return new Uint8Array(fs.readFileSync(path.join(__dirname,'public','logo-pdf.jpg')))}catch(e){return null}})();
const firma=()=>({...(db.tvrtka||{}),logo:LOGO_PDF});
const svPdfBuf=v=>{let s=null;try{if(v.zap&&v.zap.potpis)s=new Uint8Array(fs.readFileSync(otpPath(v.zap.potpis)))}catch(e){}return Buffer.from(Core.pdf(Core.svDoc(v,s,firma())))};
/* PODACI TVRTKE za zaglavlje zapisnika (logo je public/logo-pdf.jpg) */
R('GET','/api/tvrtka',1,c=>c.send(200,Object.fromEntries(Core.TVRTKA.map(k=>[k,String((db.tvrtka||{})[k]||'')]))));
R('PUT','/api/tvrtka',2,c=>{const t=db.tvrtka=db.tvrtka||{};Core.TVRTKA.forEach(k=>{if(c.b[k]!==undefined)t[k]=String(c.b[k]).trim().slice(0,150)});save();c.send(200,{ok:1})});
/* nakon potpisa naručitelja: PDF zapisnika na e-mail naručitelja */
async function svMailN(o){const z=o.zap;if(!z||!z.potpis||!z.emailN)return{};const M=mailer();if(M.err){z.mailNErr=M.err;save();return{mailN:'PDF naručitelju nije poslan: '+M.err}}const v=core.svView(o);
  try{await M.t.sendMail({from:M.from,to:z.emailN,subject:'Zapisnik o izvršenom servisu '+o.broj,
      text:'Poštovani,\n\nu privitku je zapisnik o izvršenom servisu (radni nalog '+o.broj+', '+o.adresa+'), izvršen '+core.dfmt(z.datum)+' i potpisan od '+z.potvrdio+'.\n\nLijep pozdrav,\nTiD',
      attachments:[{filename:'zapisnik-'+o.broj+'.pdf',content:svPdfBuf(v)}]});z.mailNTs=Date.now();delete z.mailNErr;save();return{mailNTo:z.emailN}}
  catch(e){z.mailNErr=String(e.message).slice(0,200);save();return{mailN:'PDF naručitelju nije poslan: '+e.message}}}
R('POST','/api/servisi/:id/zapisnik',1,async c=>{if(noAdm(c)||noNau(c))return;const o=core.svZapisnik(c.u,{...c.b,id:c.p[0]},f=>fs.existsSync(otpPath(f)));if(typeof o==='string')return c.send(400,{e:o});save();
  const r=await svMail(o),n=await svMailN(o);c.send(200,{ok:1,mail:r.mail,mailTo:r.mailTo||'',mailN:n.mailN||'',mailNTo:n.mailNTo||''})});
/* ===== ALAT – ZADUŽIVANJE ALATA =====
   Svi prijavljeni vide popis alata i gdje se koji alat nalazi. Radnik šalje zahtjev "Zaduži alat": za alat u Skladištu alata izdavatelju
   alata (Postavke → Alat), inače radniku koji alat trenutno duži. "Vrati alat" predaje alat drugom radniku ili u skladište; primatelj
   potvrđuje primitak (s napomenom) i tek tada se mijenja tko duži alat. Administratori s pravom 'al' vide put svakog alata. */
const alUrl=ids=>ids.map(id=>db.users.find(u=>u.id===id)).filter(Boolean);
const alPush=(ids,title,body)=>{const w=[],a=[];alUrl([].concat(ids)).forEach(u=>(u.role==='user'?w:a).push(u.id));if(w.length)pushU(w,title,body,'/#al');if(a.length)pushU(a,title,body,'/#aal')};
R('GET','/api/alati',1,c=>{if(noNau(c))return;const adm=!!c.q.adm&&can(c.u,'al');
  c.send(200,{list:core.alList(c.u,adm),zah:core.alZList(c.u,adm),radnici:core.svRadnici(),izd:core.alIzd(c.u),izdNames:core.alIzdIds().map(core.nameOf),skl:Core.AL_SKL,grupe:core.alGrupe()})});
R('POST','/api/alati-grupe','al',c=>{const g=core.alGrupaSave(c.u,c.b);if(typeof g==='string')return c.send(400,{e:g});save();c.send(200,{ok:1,id:g.id})});
R('DELETE','/api/alati-grupe/:id','al',c=>{const r=core.alGrupaDelete(c.u,c.p[0]);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
R('POST','/api/alati/foto','al',c=>{if(!core.alIzd(c.u))return c.send(403,{e:'Fotografiju alata dodaje izdavatelj alata.'});const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(c.b.data||''));
  const buf=m&&Buffer.from(m[1],'base64');if(!buf||buf.length<500||buf[0]!==0xFF||buf[1]!==0xD8)return c.send(400,{e:'Neispravna fotografija.'});
  const f='u-'+core.otpKey(c.u.id)+'-'+crypto.randomBytes(8).toString('hex')+'.jpg';fs.writeFileSync(otpPath(f),buf);c.send(200,{f})});
R('POST','/api/alati','al',c=>{const o=core.alSave(c.u,c.b,f=>fs.existsSync(otpPath(f)));if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1,id:o.id,inv:o.inv})});
R('DELETE','/api/alati/:id','al',c=>{const o=core.alDelete(c.u,c.p[0]);if(typeof o==='string')return c.send(400,{e:o});save();c.send(200,{ok:1})});
R('POST','/api/alati/:id/zahtjev',1,c=>{if(noAdm(c)||noNau(c))return;const r=core.alZahtjev(c.u,c.p[0],c.b);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1,toName:r.o.uid?core.nameOf(r.o.uid):'izdavatelj alata'});
  alPush(r.to,c.u.name+': zahtjev za zaduženje alata',r.o.naziv+(r.z.site?' · za gradilište '+r.z.site:'')+(r.z.nap?'\n'+r.z.nap:''))});
R('POST','/api/alati/zahtjev/:id/odustani',1,c=>{const r=core.alZOdustani(c.u,c.p[0]);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
R('POST','/api/alati/zahtjev/:id/odbij',1,c=>{const r=core.alZOdbij(c.u,c.p[0],c.b.nap);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
R('POST','/api/alati/:id/predaj',1,c=>{if(noNau(c))return;const r=core.alPredaj(c.u,c.p[0],c.b);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1});
  const p=r.o.pred;alPush(r.to,c.u.name+': predaja alata – potvrdite primitak',r.o.naziv+' · '+(p.to==='skl'?Core.AL_SKL:p.site)+' · '+core.dfmt(p.datum)+(p.nap?'\n'+p.nap:''))});
R('POST','/api/alati/:id/odustani',1,c=>{const r=core.alPOdustani(c.u,c.p[0]);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1});
  alPush(r.p.to==='skl'?core.alIzdIds():[r.p.to],'Predaja alata poništena',r.o.naziv+' · predavao/la: '+c.u.name)});
R('POST','/api/alati/:id/primi',1,c=>{if(noNau(c))return;const r=core.alPrimi(c.u,c.p[0],c.b.nap);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1});
  alPush(r.p.from==='skl'?[r.p.by]:[r.p.from],c.u.name+': primitak alata potvrđen',r.o.naziv+' · '+r.e.site+(r.e.pnap?'\nNapomena: '+r.e.pnap:''))});
R('POST','/api/alati/:id/odbij',1,c=>{const r=core.alPOdbij(c.u,c.p[0],c.b.nap);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1});
  if(r.p.from==='skl')alPush([r.p.by],c.u.name+' nije potvrdio/la primitak alata',r.o.naziv+(r.nap?'\n'+r.nap:''))});
R('POST','/api/alati/:id/preuzmi','al',c=>{const r=core.alPreuzmi(c.u,c.p[0],c.b);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1});
  alPush([r.from],'Alat je vraćen u skladište',r.o.naziv+' · upisao/la: '+c.u.name)});
/* izdavatelji alata (Postavke → Alat): odgovaraju na zahtjeve za alat iz skladišta, izdaju i primaju alat i uređuju popis */
R('GET','/api/alati-izd',2,c=>c.send(200,{kand:core.alIzdKand(),ids:db.alatIzd||[]}));
R('PUT','/api/alati-izd',2,c=>{const k=core.alIzdKand().map(x=>x.id);db.alatIzd=[...new Set((Array.isArray(c.b.ids)?c.b.ids:[]).map(String))].filter(id=>k.includes(id));save();c.send(200,{ok:1})});
/* ZNAČKE na tipkama početne stranice administracije: broj primljenih, a neobrađenih stavki po grupi (samo ono što korisnik smije vidjeti) */
R('GET','/api/znacke',1,c=>{const u=c.u,z={};
  if(can(u,'ot'))z.aot=db.otpremnice.filter(o=>o.ts>(u.otpSeen||0)&&o.uid!==u.id).length;
  if(can(u,'nm'))z.anm=core.nmNeobr(u);
  if(can(u,'sv'))z.asv=core.svCekaPregled();
  if(can(u,'al'))z.aal=core.alZnA(u);
  const op=k=>db[k].filter(q=>q.status==='open').length;
  if(can(u,'sl'))z.asl=op('slreq');if(can(u,'go'))z.ago=op('gorq');if(can(u,'iz'))z.aiz=op('requests');if(can(u,'gr'))z.agr=op('sitereq');
  z.aev=(z.asl||0)+(z.ago||0)+(z.aiz||0)+(z.agr||0);c.send(200,z)});
R('POST','/api/otpremnice/seen','ot',c=>{c.u.otpSeen=Date.now();save();c.send(200,{ok:1})});
R('DELETE','/api/narudzbe/:id',1,c=>{if(noAdm(c))return;const r=core.nmDelete(c.u,c.p[0]);if(typeof r==='string')return c.send(400,{e:r});save();c.send(200,{ok:1})});
/* Zahtjev radnika za novo gradilište */
R('POST','/api/sitereq',1,c=>{if(noAdm(c))return;const t=String(c.b.text||'').trim().slice(0,200);if(!t)return c.send(400,{e:'Upišite opisni naziv gradilišta.'});
  db.sitereq.push({id:crypto.randomUUID(),uid:c.u.id,text:t,ts:Date.now(),status:'open'});save();c.send(200,{ok:1})});
R('DELETE','/api/sitereq/:id',1,c=>wd(c,'sitereq'));
R('POST','/api/sitereq/:id/decide','gr',c=>{const r=db.sitereq.find(x=>x.id===c.p[0]);if(!r||r.status!=='open')return c.send(404,{e:'Zahtjev nije pronađen ili je već riješen.'});
  r.decided=Date.now();r.decidedBy=c.u.id;
  if(c.b.approve){const nm=String(c.b.name||'').trim().slice(0,100);if(!nm)return c.send(400,{e:'Upišite naziv gradilišta.'});
    if(!db.sites.includes(nm)){db.sites.push(nm);addNews([nm],r.uid)}r.status='approved';r.site=nm;pushU(r.uid,'Zahtjev za novo gradilište prihvaćen',nm,'/')}
  else{r.status='rejected';r.note=String(c.b.note||'').trim().slice(0,200);core.notify(r.uid,'Zahtjev za novo gradilište „'+r.text+'“ je odbijen'+(r.note?' ('+r.note+')':'')+'.','')}
  save();c.send(200,{ok:1})});
const appUrl=c=>{if(db.appUrl)return db.appUrl.replace(/\/+$/,'');const h=String(c.h.host||'localhost');const pr=String(c.h['x-forwarded-proto']||'').split(',')[0]||(/"scheme":"https"/.test(String(c.h['cf-visitor']||''))?'https':'http');return pr+'://'+h};
const genPw=()=>{const a='abcdefghjkmnpqrstuvwxyz23456789';let p='';for(let i=0;i<10;i++)p+=a[crypto.randomInt(a.length)];return p};
R('GET','/api/smtp',2,c=>{const m=db.smtp||{};c.send(200,{host:m.host||'',port:m.port||587,secure:!!m.secure,user:m.user||'',passSet:!!m.pass,from:m.from||'',appUrl:db.appUrl||'',detected:appUrl({h:c.h}),env:!m.host&&!!process.env.SMTP_HOST})});
R('PUT','/api/smtp',2,c=>{const b=c.b,m=db.smtp=db.smtp||{},str=v=>String(v==null?'':v).trim().slice(0,200);
  m.host=str(b.host);m.port=parseInt(b.port)||587;m.secure=!!b.secure;m.user=str(b.user);m.from=str(b.from);if(b.pass)m.pass=String(b.pass).slice(0,200);if(b.clearPass)m.pass='';
  const u=str(b.appUrl);if(u&&!/^https?:\/\/[^\s]+$/i.test(u))return c.send(400,{e:'Adresa aplikacije mora počinjati s https:// (npr. https://sati.vasadomena.hr).'});db.appUrl=u;save();c.send(200,{ok:1})});
R('POST','/api/smtp/test',2,async c=>{const M=mailer();if(M.err)return c.send(400,{e:M.err});if(!c.u.email)return c.send(400,{e:'Upišite svoj e-mail u popisu korisnika (gumb E-mail).'});
  try{await M.t.sendMail({from:M.from,to:c.u.email,subject:'Probna poruka – TiDy Connect',text:'E-mail iz aplikacije radi.\n\nAdresa aplikacije: '+appUrl(c)});c.send(200,{ok:1,to:c.u.email})}catch(e){c.send(400,{e:'Slanje nije uspjelo: '+e.message})}});
R('POST','/api/users/:id/sendlogin',2,async c=>{const u=db.users.find(x=>x.id===c.p[0]&&!x.deleted);if(!u)return c.send(404,{e:'Korisnik nije pronađen.'});
  if(u.disabled)return c.send(400,{e:'Prijava ovog korisnika je onemogućena. Prvo je omogućite.'});
  if(!u.email)return c.send(400,{e:'Korisnik nema upisan e-mail.'});
  const M=mailer();if(M.err)return c.send(400,{e:M.err});
  const pw=genPw(),url=appUrl(c);
  const text='Poštovani/a '+u.name+',\n\nevo vaših podataka za prijavu u aplikaciju TiDy Connect:\n\nAdresa: '+url+'\nKorisničko ime: '+u.username+'\nLozinka: '+pw+'\n\nNakon prve prijave promijenite lozinku (gumb „Lozinka“ na početnoj stranici).\nNa mobitelu adresu možete dodati na početni zaslon (Chrome: izbornik → Dodaj na početni zaslon; iPhone: Dijeli → Dodaj na početni zaslon).\n\nOva poruka je poslana automatski. Ako je niste očekivali, javite se administratoru.';
  try{await M.t.sendMail({from:M.from,to:u.email,subject:'Pristup aplikaciji TiDy Connect',text})}catch(e){return c.send(400,{e:'Slanje nije uspjelo, lozinka nije promijenjena: '+e.message})}
  u.salt=crypto.randomBytes(16).toString('hex');u.hash=hash(pw,u.salt);u.loginSent=Date.now();save();c.send(200,{ok:1,to:u.email})});
R('POST','/api/users/:id/purge',2,c=>{const u=db.users.find(x=>x.id===c.p[0]);
  if(!u||u.purged)return c.send(404,{e:'Nije pronađeno.'});if(!u.deleted)return c.send(400,{e:'Trajno se može obrisati samo prethodno izbrisan korisnik.'});
  /* ime ostaje zbog evidencije (unosi, izvještaji), sve ostalo se briše; korisnik se više nigdje ne nudi */
  u.purged=Date.now();u.email='';delete u.salt;delete u.hash;delete u.loginSent;save();c.send(200,{ok:1})});
R('GET','/api/users',1,c=>{const full=c.u.role==='admin';if(!full&&c.u.role!=='vod'&&!pravaOf(c.u).length)return c.send(403,{e:'Samo za administratore.'});
  /* djelomični administrator dobiva samo imena i stanje korisnika (bez korisničkih imena i e-mailova) */
  c.send(200,db.users.filter(u=>!u.purged).map(({id,name,username,role,email,disabled,deleted,loginSent,prava,nau})=>full?({id,name,username:deleted?'':username,role,nau:!!nau,email,disabled:!!disabled,deleted:deleted||0,loginSent:loginSent||0,prava:role!=='admin'&&Array.isArray(prava)?prava:[]}):({id,name,role,nau:!!nau,disabled:!!disabled,deleted:deleted||0})))});
R('POST','/api/users',2,c=>{const b=c.b,un=String(b.username||'').trim().toLowerCase(),pw=String(b.password||'');
  if(!String(b.name||'').trim()||!un||pw.length<6)return c.send(400,{e:'Unesite ime i prezime, korisničko ime i lozinku (min. 6 znakova).'});
  if(db.users.some(u=>u.username===un))return c.send(400,{e:'Korisničko ime već postoji.'});
  const nu=addUser(String(b.name).trim(),un,pw,uloga(b.role),String(b.email||'').trim());nu.prava=[];if(b.role==='nau')nu.nau=true;save();c.send(200,{ok:1})});
R('PUT','/api/users/:id',2,c=>{const u=db.users.find(x=>x.id===c.p[0]);if(!u)return c.send(404,{e:'Nije pronađeno.'});
  if(u.deleted)return c.send(400,{e:'Korisnik je izbrisan.'});const b=c.b,bad=e=>c.send(400,{e});
  /* prvo sve provjeri, pa tek onda spremi */
  if(b.password!==undefined&&b.password!==''&&String(b.password).length<6)return bad('Lozinka mora imati barem 6 znakova.');
  if(b.name!==undefined&&!String(b.name).trim())return bad('Upišite ime i prezime.');
  let un;if(b.username!==undefined){un=String(b.username).trim().toLowerCase();
    if(!un||/^~/.test(un)||/\s/.test(un))return bad('Korisničko ime ne smije biti prazno ni sadržavati razmake.');
    if(db.users.some(x=>x!==u&&x.username===un))return bad('Korisničko ime "'+un+'" već koristi drugi korisnik.')}
  let em;if(b.email!==undefined){em=String(b.email).trim();if(em&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em))return bad('Neispravna e-mail adresa.')}
  if(b.disabled!==undefined&&u.id===c.u.id)return bad('Ne možete onemogućiti sami sebe.');
  /* uloga: 'admin', 'user' (radnik) ili 'vod' (voditelj radova: samo odabrane funkcije administratorskog dijela) */
  if(b.role!==undefined&&u.id===c.u.id&&uloga(b.role)!==u.role)return bad('Ne možete promijeniti vlastitu ulogu.');
  if(b.password){u.salt=crypto.randomBytes(16).toString('hex');u.hash=hash(String(b.password),u.salt)}
  if(b.name!==undefined)u.name=String(b.name).trim().slice(0,100);if(un!==undefined)u.username=un;if(em!==undefined)u.email=em;
  if(b.disabled!==undefined)u.disabled=!!b.disabled;if(b.role!==undefined&&u.id!==c.u.id){const r=uloga(b.role),n=b.role==='nau';if(r!==u.role||n!==!!u.nau)u.prava=[];u.role=r;if(n)u.nau=true;else delete u.nau}
  if(Array.isArray(b.prava))u.prava=(u.role==='vod'?FUNK:GRUPE).filter(g=>b.prava.includes(g));if(u.role==='admin'||u.nau)u.prava=[];
  save();c.send(200,{ok:1})});
R('DELETE','/api/users/:id',2,c=>{if(c.p[0]===c.u.id)return c.send(400,{e:'Ne možete obrisati sami sebe.'});
  /* Brisanje je logičko: unosi i ime ostaju u evidenciji, a prijava i novi podaci više nisu mogući. */
  const u=db.users.find(x=>x.id===c.p[0]);if(!u||u.deleted)return c.send(404,{e:'Nije pronađeno.'});
  u.deleted=Date.now();u.disabled=true;u.username='~'+u.id;u.email='';
  for(const k of ['slreq','gorq','requests'])db[k]=db[k].filter(x=>!(x.uid===u.id&&x.status==='open'));
  db.obav=db.obav.filter(o=>o.uid!==u.id);save();c.send(200,{ok:1})});
R('POST','/api/password',1,c=>{const n=String(c.b.new||'');
  if(hash(String(c.b.old||''),c.u.salt)!==c.u.hash)return c.send(400,{e:'Stara lozinka nije točna.'});
  if(n.length<6)return c.send(400,{e:'Nova lozinka mora imati barem 6 znakova.'});
  c.u.salt=crypto.randomBytes(16).toString('hex');c.u.hash=hash(n,c.u.salt);save();c.send(200,{ok:1})});
const vp=p=>/^(\d{4}|all)$/.test(p||'');
R('GET','/api/sitehours','gr',c=>vp(c.q.period)?c.send(200,core.siteHours(c.q.period,String(c.q.site||''))):c.send(400,{e:'Neispravno razdoblje.'}));
R('GET','/api/sitehours.csv','gr',c=>vp(c.q.period)?c.raw(200,core.siteCsv(c.q.period,String(c.q.site||'')),{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="sati-po-gradilistima-'+c.q.period+'.csv"'}):c.send(400,{e:'Neispravno razdoblje.'}));
R('GET','/api/sitehours.xlsx','gr',c=>vp(c.q.period)?c.raw(200,Buffer.from(core.siteXlsx(c.q.period,String(c.q.site||''))),{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="sati-po-gradilistima-'+c.q.period+'.xlsx"'}):c.send(400,{e:'Neispravno razdoblje.'}));
R('GET','/api/stats','st',c=>/^\d{4}(-\d{2})?$/.test(c.q.period||'')?c.send(200,core.stats(c.q.period,todayStr())):c.send(400,{e:'Neispravno razdoblje.'}));
R('GET','/api/report','ev',c=>valid(c.q.month)?c.send(200,core.report(c.q.month,flt(c.q),todayStr())):c.send(400,{e:'Neispravan mjesec.'}));
R('GET','/api/report.csv','iz',c=>{if(!valid(c.q.month))return c.send(400,{e:'Neispravan mjesec.'});const k=['sum','day','site','det','sl','mis'].includes(c.q.kind)?c.q.kind:'sum';
  c.raw(200,core.csv(c.q.month,k,flt(c.q),todayStr()),{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+({det:'unosi-',day:'sati-po-danima-',site:'po-gradilistima-',sl:'slobodni-dani-',mis:'bez-unosa-'}[k]||'sazetak-')+c.q.month+'.csv"'})});
/* ŠIHTERICE: list po radniku u obliku tvrtkinog predloška (predlosci/sihterica), za sve radnike ili odabranog */
const Sih=require('./sihterica.js'),SIHD=path.join(__dirname,'predlosci','sihterica'),SIHT=Object.fromEntries(fs.readdirSync(SIHD).map(f=>[f,f.endsWith('.png')?fs.readFileSync(path.join(SIHD,f)):fs.readFileSync(path.join(SIHD,f),'utf8')]));
/* radnik vidi samo svoju šihtericu (uid iz prijave, parametar uid se ne koristi) */
R('GET','/api/moja-sihterica.pdf',1,c=>{if(!valid(c.q.month))return c.send(400,{e:'Neispravan mjesec.'});const l=core.sihterice(c.q.month,c.u.id).filter(s=>s);if(!l.length)return c.send(400,{e:'Nema podataka za taj mjesec.'});
  c.raw(200,Buffer.from(Core.sihPdf(l,c.q.month,LOGO_PDF)),{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="sihterica-'+c.q.month+'.pdf"'})});
R('GET','/api/sihterice.pdf','iz',c=>{if(!valid(c.q.month))return c.send(400,{e:'Neispravan mjesec.'});const l=core.sihterice(c.q.month,String(c.q.uid||''));if(!l.length)return c.send(400,{e:'Nema radnika za taj mjesec.'});
  c.raw(200,Buffer.from(Core.sihPdf(l,c.q.month,LOGO_PDF)),{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="sihterice-'+c.q.month+(l.length===1?'-'+l[0].name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/Đ/g,'D').replace(/đ/g,'d').replace(/[^\w]+/g,'-').replace(/^-|-$/g,''):'')+'.pdf"'})});
R('GET','/api/sihterice.xlsx','iz',c=>{if(!valid(c.q.month))return c.send(400,{e:'Neispravan mjesec.'});const l=core.sihterice(c.q.month,String(c.q.uid||''));if(!l.length)return c.send(400,{e:'Nema radnika za taj mjesec.'});
  c.raw(200,Buffer.from(Sih.build(SIHT,l,Core.zip)),{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="sihterice-'+c.q.month+(l.length===1?'-'+l[0].name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/Đ/g,'D').replace(/đ/g,'d').replace(/[^\w]+/g,'-').replace(/^-|-$/g,''):'')+'.xlsx"'})});
R('GET','/api/report.xlsx','iz',c=>valid(c.q.month)?c.raw(200,Buffer.from(core.xlsx(c.q.month,flt(c.q),todayStr())),{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="izvjestaj-'+c.q.month+'.xlsx"'}):c.send(400,{e:'Neispravan mjesec.'}));
R('POST','/api/report/send','iz',async c=>{if(!valid(c.b.month))return c.send(400,{e:'Neispravan mjesec.'});
  try{c.send(200,{msg:await mail(c.b.month)})}catch(e){c.send(500,{e:'Slanje nije uspjelo: '+e.message})}});

http.createServer((req,res)=>{
  const url=new URL(req.url,'http://x');
  const raw=(code,t,h)=>{h=h||{};if(url.pathname.startsWith('/api/')&&!h['Cache-Control'])h['Cache-Control']='no-store';res.writeHead(code,h);res.end(t)};
  const send=(code,o,h)=>raw(code,JSON.stringify(o),{'Content-Type':'application/json; charset=utf-8',...h});
  if(req.method==='GET'&&(url.pathname==='/'||url.pathname==='/index.html'))
    {/* core.js s oznakom verzije (hash sadržaja): preglednik nakon nadogradnje ne može koristiti staru kopiju */
    const cv=require('crypto').createHash('sha1').update(fs.readFileSync(path.join(__dirname,'core.js'))).digest('hex').slice(0,10);
    return raw(200,fs.readFileSync(path.join(__dirname,'public','index.html'),'utf8').replace('<script src="/core.js"></script>','<script src="/core.js?v='+cv+'"></script>'),{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'});}
  /* ikone za početni zaslon mobitela (logo tvrtke) i manifest */
  {const IK={'/icon-192.png':'image/png','/icon-512.png':'image/png','/icon-maskable-512.png':'image/png','/apple-touch-icon.png':'image/png','/apple-touch-icon-precomposed.png':'image/png','/favicon.png':'image/png','/badge-96.png':'image/png','/logo-pdf.jpg':'image/jpeg','/favicon.ico':'image/png','/manifest.webmanifest':'application/manifest+json'},t=req.method==='GET'&&IK[url.pathname];
   if(t){const f=url.pathname==='/apple-touch-icon-precomposed.png'?'apple-touch-icon.png':url.pathname==='/favicon.ico'?'favicon.png':url.pathname.slice(1);return raw(200,fs.readFileSync(path.join(__dirname,'public',f)),{'Content-Type':t,'Cache-Control':'public, max-age=86400'})}}
  /* ugrađeni preglednik PDF-a (PDF.js iz public/pdfjs, bez vanjskih servisa) */
  {const m=req.method==='GET'&&/^\/pdfjs\/((?:standard_fonts\/)?[A-Za-z0-9_][A-Za-z0-9_.-]*\.(js|pfb|ttf))$/.exec(url.pathname);
   if(m){const f=path.join(__dirname,'public','pdfjs',m[1]);if(!fs.existsSync(f))return raw(404,'');return raw(200,fs.readFileSync(f),{'Content-Type':m[2]==='js'?'application/javascript; charset=utf-8':m[2]==='ttf'?'font/ttf':'application/octet-stream','Cache-Control':'public, max-age=604800'})}}
  if(req.method==='GET'&&url.pathname==='/sw.js')
    return raw(200,fs.readFileSync(path.join(__dirname,'public','sw.js')),{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache','Service-Worker-Allowed':'/'});
  if(req.method==='GET'&&url.pathname==='/logo.png')
    return raw(200,fs.readFileSync(path.join(__dirname,'public','logo.png')),{'Content-Type':'image/png','Cache-Control':'public, max-age=86400'});
  if(req.method==='GET'&&url.pathname==='/core.js')
    return raw(200,fs.readFileSync(path.join(__dirname,'core.js')),{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache'});
  const lim=url.pathname==='/api/poruke/prilog'?15e6:1e6;let body='';req.on('data',d=>{body+=d;if(body.length>lim)req.destroy()});
  req.on('end',()=>{
    for(const [m,re,auth,fn,key] of routes){
      const x=m===req.method&&re.exec(url.pathname);if(!x)continue;
      let b={};try{b=body?JSON.parse(body):{}}catch(e){return send(400,{e:'Neispravan zahtjev.'})}
      const c={b,p:x.slice(1),q:Object.fromEntries(url.searchParams),h:req.headers,send,raw,ip:clientIp(req)};
      if(auth){const t=/(?:^|;\s*)t=([^;]+)/.exec(req.headers.cookie||'');
        if(t&&sign(t[1].split('.')[0])===t[1])c.u=db.users.find(u=>u.id===t[1].split('.')[0]);
        if(c.u&&(c.u.disabled||c.u.deleted))return send(401,{e:'Račun je onemogućen. Obratite se administratoru.'});
        if(!c.u)return send(401,{e:'Prijavite se.'});
        if(auth===2&&c.u.role!=='admin')return send(403,{e:'Samo za administratore.'});
        if((typeof auth==='string'||Array.isArray(auth))&&!can(c.u,auth))return send(403,{e:'Nemate pravo pristupa ovom dijelu.'})}
      const ak=req.method!=='GET'&&AKT[key];
      if(ak){let u=c.u,pre;try{if(!u)u=db.users.find(x=>x.username===String(b.username||'').trim().toLowerCase());if(u&&u.role==='user'&&ak.pre)pre=ak.pre(c)}catch(e){}
        if(u&&u.role==='user')c.send=(code,o,h)=>{if(code===200)try{const[t,d]=ak.f(c,pre,o);const n=key==='POST /api/narudzbe'&&o&&db.narudzbe.find(x=>x.id===o.id&&x.status==='sent');let h='';try{h=AKH[key]?AKH[key](c,o)||'':''}catch(e){}aktAdd(u,t,d,{g:AKG[key],to:n?n.adminId:'',np:AKNP.has(key),h})}catch(e){console.error(e)}send(code,o,h)}}
      /* DNEVNIK PROMJENA: uspješne izmjene administratora, voditelja i radnika s pravima (core dnevnik) */
      if(c.u&&req.method!=='GET'){const s=url.pathname.replace(/^\/api\//,'').split('/').map(x=>{try{return decodeURIComponent(x)}catch(e){return x}}),u=c.u,grp=auth!==1,P=dn.pre(req.method,u,s,b),s0=c.send;
        c.send=(code,o,h)=>{if(code===200&&!(o&&o.potvrda))try{const z=dn.rec(req.method,u,s,b,P,grp);if(z){dn.push(u,z);save()}}catch(e){console.error(e)}s0(code,o,h)}}
      return Promise.resolve(fn(c)).catch(e=>{console.error(e);send(500,{e:'Greška na serveru.'})});
    }
    send(404,{e:'Nije pronađeno.'});
  });
}).listen(PORT,()=>console.log('Aplikacija radi na http://localhost:'+PORT));
