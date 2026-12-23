'use strict';
/* ===== NAJBOLJI DJELATNIK – TAJNO GLASANJE (DATA_VERSION 23) =====
   db.glas     = {naziv, kand:[uid], rok:'YYYY-MM-DDTHH:MM' (vrijeme servera), glasaju:'svi'|'radnici', st:'priprema'|'otvoreno'|'zatvoreno', obj:null|{ts,pob:[uid]}}
   db.glasali  = [uid]              TKO je glasao – uvijek složeno po uid-u, pa se ne vidi redoslijed glasanja
   db.glasKrugovi = [{krug,kand,glasovi}] zbrojevi ranijih krugova (kod izjednačenja)
   db.glasovi  = {uid kandidata: n} ZBROJ glasova – ključevi se upisuju pri otvaranju redom kandidata, ne redom glasova
   Između ta dva podatka nema veze: ne sprema se ni vrijeme ni redoslijed glasa, a odabir se ne zapisuje ni u log ni u Aktivnosti. */
const GLASAJU=['svi','radnici'];
module.exports=db=>{
  const G=()=>db.glas;
  const aktivan=u=>u&&!u.deleted&&!u.disabled;
  /* kandidat može biti samo radnik: ne administrator, voditelj radova ni naučnik (Denis 23.12.2026.) */
  const mozeKandidat=u=>aktivan(u)&&u.role==='user'&&!u.nau;
  const nameOf=id=>(db.users.find(u=>u.id===id)||{}).name||'?';
  const rokMs=r=>{const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(r||'');return m?+new Date(+m[1],m[2]-1,+m[3],+m[4],+m[5]):NaN};
  /* smije li korisnik glasati (prema postavci "Glasaju") */
  const smije=u=>aktivan(u)&&(G().glasaju==='svi'||u.role==='user');
  /* rok je prošao → glasanje se zatvara; 10 minuta nakon roka pobjednik se objavljuje sam (Denis 23.12.2026.),
     osim kod izjednačenog rezultata ili ako je administrator povukao objavu – tada odlučuje administrator.
     Vraća 0 (ništa), 1 (promjena, treba save) ili 2 (upravo objavljen pobjednik – poslati poruke). */
  const OBJ_ODGODA=10*6e4;
  function tick(now){const g=G();let r=0;
    if(g.st==='otvoreno'&&now>=rokMs(g.rok)){g.st='zatvoreno';r=1}
    if(g.st==='zatvoreno'&&!g.obj&&!g.objRuc&&now>=rokMs(g.rok)+OBJ_ODGODA){const v=vodeci();if(v.length===1){g.obj={ts:now,pob:v,auto:true};r=2}}
    return r}
  function vodeci(){const l=G().kand.map(id=>({id,n:db.glasovi[id]||0})),max=Math.max(0,...l.map(x=>x.n));return max?l.filter(x=>x.n===max).map(x=>x.id):[]}
  const pobjednik=uid=>!!(G().obj&&G().obj.pob.includes(uid));
  const kandidati=()=>G().kand.filter(id=>mozeKandidat(db.users.find(u=>u.id===id)));
  /* sažetak za svakog korisnika (/api/me): bez ikakvih brojeva glasova */
  function zaKorisnika(u){const g=G(),glasao=db.glasali.includes(u.id),s=smije(u);
    const r={st:g.st,naziv:g.naziv,rok:g.rok,smije:s,glasao,pob:pobjednik(u.id),krug:g.krug||1};
    if(g.st==='otvoreno'&&s&&!glasao)r.kand=kandidati().filter(id=>id!==u.id).map(id=>({id,name:nameOf(id)})).sort((a,b)=>a.name.localeCompare(b.name,'hr'));
    if(g.obj)r.obj={pob:g.obj.pob.map(nameOf),ts:g.obj.ts};
    return r}
  /* glas: jedan po korisniku, nikad za sebe, samo za kandidata, samo dok je otvoreno */
  function glasaj(u,kid,now){tick(now);const g=G();kid=String(kid||'');
    if(g.st!=='otvoreno')return 'Glasanje nije otvoreno.';
    if(!smije(u))return 'Nemate pravo glasati.';
    if(db.glasali.includes(u.id))return 'Već ste glasali. Glas se ne može promijeniti ni ponoviti.';
    if(kid===u.id)return 'Ne možete glasati za sebe.';
    if(!kandidati().includes(kid))return 'Odaberite jednog od kandidata.';
    db.glasali.push(u.id);db.glasali.sort();
    db.glasovi[kid]=(db.glasovi[kid]||0)+1;
    return null}
  const ovlasteni=()=>db.users.filter(smije).length;
  /* administrator: postavke, broj glasalih; poredak tek kad je zatvoreno */
  function zaAdmina(){const g=G(),r={naziv:g.naziv,kand:g.kand.map(id=>({id,name:nameOf(id)})),rok:g.rok,glasaju:g.glasaju,st:g.st,glasalo:db.glasali.length,ovlasteni:ovlasteni(),
      obj:g.obj?{pob:g.obj.pob.map(nameOf),ts:g.obj.ts}:null,mozeKand:!db.glasali.length,
      korisnici:db.users.filter(mozeKandidat).map(u=>({id:u.id,name:u.name,uloga:u.role==='admin'?'administrator':u.role==='vod'?'voditelj radova':u.nau?'naučnik':'radnik'})).sort((a,b)=>a.name.localeCompare(b.name,'hr'))};
    r.objAuto=g.obj||g.objRuc?'':g.rok;r.izjednaceno=g.st==='zatvoreno'&&!g.obj&&vodeci().length>1;r.krug=g.krug||1;
    r.krugovi=db.glasKrugovi.map(k=>({krug:k.krug,poredak:k.kand.map(id=>({name:nameOf(id),n:k.glasovi[id]||0})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name,'hr'))}));
    if(g.st==='zatvoreno')r.poredak=g.kand.map(id=>({id,name:nameOf(id),n:db.glasovi[id]||0})).sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name,'hr'));
    return r}
  function postavke(b){const g=G();
    if(b.naziv!==undefined){const n=String(b.naziv).trim().slice(0,80);if(!n)return 'Upišite naziv glasanja.';g.naziv=n}
    if(b.rok!==undefined){const r=String(b.rok);if(isNaN(rokMs(r)))return 'Upišite datum i sat roka.';g.rok=r}
    if(b.glasaju!==undefined){if(!GLASAJU.includes(b.glasaju))return 'Neispravan izbor tko glasa.';if(db.glasali.length&&b.glasaju!==g.glasaju)return 'Tko glasa ne može se mijenjati nakon prvog glasa.';g.glasaju=b.glasaju}
    if(b.kand!==undefined){const ids=[...new Set((Array.isArray(b.kand)?b.kand:[]).map(String))].filter(id=>mozeKandidat(db.users.find(u=>u.id===id)));
      if(db.glasali.length&&(ids.length!==g.kand.length||ids.some(id=>!g.kand.includes(id))))return 'Kandidati se ne mogu mijenjati nakon prvog glasa.';g.kand=ids}
    return null}
  function otvori(now){const g=G();
    if(g.obj)return 'Pobjednik je već objavljen.';
    if(kandidati().length<2)return 'Odaberite barem dva kandidata.';
    if(!(rokMs(g.rok)>now))return 'Rok je prošao. Upišite novi rok pa otvorite glasanje.';
    for(const id of g.kand)if(!(id in db.glasovi))db.glasovi[id]=0;
    g.st='otvoreno';return null}
  function zatvori(){const g=G();if(g.st!=='otvoreno')return 'Glasanje nije otvoreno.';g.st='zatvoreno';return null}
  /* ručna objava (samo kad je jedan vodeći); da=false povlači objavu */
  function objavi(now,da){const g=G();if(g.st!=='zatvoreno')return 'Pobjednika možete objaviti tek kad je glasanje zatvoreno.';
    if(!da){g.obj=null;g.objRuc=true;return null}
    const v=vodeci();if(!v.length)return 'Nema glasova.';
    if(v.length>1)return 'Rezultat je izjednačen. Pokrenite novi krug glasanja između izjednačenih kandidata.';
    g.obj={ts:now,pob:v};g.objRuc=true;return null}
  /* NOVI KRUG (Denis 23.12.2026.): kod izjednačenja glasa se ponovno, samo između kandidata s najviše glasova.
     Zbroj prethodnog kruga ostaje administratoru (db.glasKrugovi), tko je glasao i zbroj kreću od nule. */
  function noviKrug(now,rok){const g=G();if(g.st!=='zatvoreno'||g.obj)return 'Novi krug je moguć samo kad je glasanje zatvoreno i pobjednik nije objavljen.';
    const v=vodeci();if(v.length<2)return 'Rezultat nije izjednačen.';
    rok=String(rok||'');if(!(rokMs(rok)>now))return 'Upišite rok novog kruga (datum i sat u budućnosti).';
    db.glasKrugovi.push({krug:g.krug||1,kand:g.kand.slice(),glasovi:{...db.glasovi}});
    g.krug=(g.krug||1)+1;g.kand=v;g.rok=rok;g.objRuc=false;g.tieJav=0;db.glasali=[];db.glasovi={};
    return otvori(now)}
  return{noviKrug,pobjednik,vodeci,zaKorisnika,zaAdmina,glasaj,postavke,otvori,zatvori,objavi,tick,smije,rokMs,ovlasteni};
};
module.exports.migracija=d=>{
  if(!d.glas||typeof d.glas!=='object')d.glas={naziv:'Najbolji djelatnik 2026.',kand:[],rok:'2026-12-23T22:00',glasaju:'svi',st:'priprema',obj:null};
  if(!Array.isArray(d.glasali))d.glasali=[];
  if(!d.glasovi||typeof d.glasovi!=='object')d.glasovi={};
  if(!Array.isArray(d.glasKrugovi))d.glasKrugovi=[];if(!d.glas.krug)d.glas.krug=1;
};
