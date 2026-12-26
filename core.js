'use strict';
/* Zajednička poslovna logika: koristi je server (Node.js) i demo u pregledniku. */
(function (root) {
  const VRSTE = ['Redovan rad', 'Bolovanje', 'Godišnji odmor', 'Slobodan dan', 'Praznik', 'Rad na praznik', 'Praktična nastava', 'Bolest', 'Odobren izostanak'];
  const NERAD = ['Bolovanje', 'Godišnji odmor', 'Slobodan dan', 'Praznik', 'Bolest', 'Odobren izostanak'];
  /* NAUČNIK (korisnik s users[].nau): samo šihterica i ove tri vrste upisa; Praktična nastava upisuje se kao rad (gradilište, sati, topli obrok, bez terenskog dodatka) */
  const VRSTE_NAU = ['Praktična nastava', 'Bolest', 'Odobren izostanak'];
  const vrsteOf = u => u && u.nau ? VRSTE_NAU : VRSTE.filter(v => !VRSTE_NAU.includes(v));
  const PRAZNIK_VRSTE = ['Praznik', 'Rad na praznik'];
  const FIKSNI_SATI = 8; /* za NERAD vrste sati su fiksni i unosi ih aplikacija */
  const NULA_SATI = ['Slobodan dan', 'Bolest', 'Odobren izostanak']; /* NERAD vrste s 0 sati (naučnik: Bolest, Odobren izostanak) */
  const pad = n => String(n).padStart(2, '0');
  const r2 = n => Math.round(n * 100) / 100;
  const vr = e => e.vrsta || 'Redovan rad';
  /* Prekovremeni rad: po radniku i danu zbroj sati rada (bez bolovanja, godišnjeg, slobodnog dana i praznika) iznad 9 h (pon-čet), iznad 8 h (petak),
     a subotom i nedjeljom svi sati; svi sati 'Rada na praznik' uvijek su prekovremeni. Višak se raspoređuje na unose redom unosa (prvo redovni dio, ostatak na kasnije unose). */
  /* Slobodan dan, Bolest i Odobren izostanak uvijek se broje kao 0 h (i stari unosi spremljeni s 8 h) */
  const hrs = e => NULA_SATI.includes(vr(e)) ? 0 : (+e.hours || 0);
  const otLimit = d => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6 ? 0 : w === 5 ? 8 : 9; };
  function otMap(entries) {
    const g = {}, out = new Map();
    entries.filter(e => !NERAD.includes(vr(e))).forEach(e => { if (vr(e) === 'Rad na praznik') { out.set(e.id, Math.round(e.hours * 100) / 100); return; } (g[e.uid + '|' + e.date] = g[e.uid + '|' + e.date] || []).push(e); });
    Object.values(g).forEach(l => { l.sort((a, b) => (a.ts || 0) - (b.ts || 0)); let cap = otLimit(l[0].date); l.forEach(e => { const reg = Math.min(e.hours, cap); cap -= reg; out.set(e.id, Math.round((e.hours - reg) * 100) / 100); }); });
    return out;
  }
  /* Sati za slobodan dan u mjesecu: prijenos iz proslog mjeseca (automatski visak proslog mjeseca ili rucno, moze biti negativan)
     + 1 h za svaki dan s ukupnim radom >= 9 h (Praznik/Bolovanje/Godisnji/Slobodan dan se ne racunaju kao rad) - 8 h za svaki Slobodan dan u tom mjesecu */
  function bank(list, month, prijenos) {
    const byDay = {}; let used = 0;
    list.forEach(e => { if (!e.date.startsWith(month)) return; const v = vr(e); if (v === 'Slobodan dan') { used++; return; } if (NERAD.includes(v)) return; byDay[e.date] = (byDay[e.date] || 0) + (+e.hours || 0); });
    return (+prijenos || 0) + Object.values(byDay).filter(h => h >= 9).length - 8 * used;
  }
  const S = (l, f) => l.reduce((a, x) => a + f(x), 0);

  /* ---- kalendar: hrvatski blagdani i radni dani ---- */
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
      l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(y, mo - 1, da);
  }
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  function holidays(y) {
    const s = new Set(['01-01', '01-06', '05-01', '05-30', '06-22', '08-05', '08-15', '11-01', '11-18', '12-25', '12-26'].map(x => y + '-' + x)), e = easter(y);
    [0, 1, 60].forEach(o => s.add(iso(e + o * 864e5)));
    return s;
  }
  /* Fond sati: svi dani od ponedjeljka do petka (praznici na radni dan ulaze u zbroj) x 8 h */
  const FOND_DNEVNO = 8;
  function weekdays(month) {
    const y = +month.slice(0, 4), m = +month.slice(5, 7), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), out = [];
    for (let d = 1; d <= n; d++) { const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); if (w !== 0 && w !== 6) out.push(month + '-' + pad(d)); }
    return out;
  }
  function fond(month) { const dani = weekdays(month).length; return { dani, dnevno: FOND_DNEVNO, sati: dani * FOND_DNEVNO }; }
  function workdays(month) {
    const y = +month.slice(0, 4), m = +month.slice(5, 7), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), h = holidays(y), out = [];
    for (let d = 1; d <= n; d++) {
      const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(), ds = month + '-' + pad(d);
      if (w !== 0 && w !== 6 && !h.has(ds)) out.push(ds);
    }
    return out;
  }

  /* ---- zip (bez kompresije) i xlsx bez ovisnosti ---- */
  const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(files) {
    const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), d = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(d);
      const lh = new Uint8Array(30 + nm.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(10, 0, true); v.setUint16(12, 0x5C21, true);
      v.setUint32(14, crc, true); v.setUint32(18, d.length, true); v.setUint32(22, d.length, true); v.setUint16(26, nm.length, true); lh.set(nm, 30);
      const ch = new Uint8Array(46 + nm.length), c = new DataView(ch.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x5C21, true);
      c.setUint32(16, crc, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true); ch.set(nm, 46);
      parts.push(lh, d); cen.push(ch); off += lh.length + d.length;
    }
    const cs = S(cen, x => x.length), end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
    const all = parts.concat(cen, [end]), out = new Uint8Array(S(all, x => x.length)); let p = 0;
    for (const x of all) { out.set(x, p); p += x.length; }
    return out;
  }
  const col = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function sheetXml(t) {
    const rows = [t.head].concat(t.rows, t.total ? [t.total] : []), w = t.head.map((_, i) => Math.min(48, Math.max(8, ...rows.map(r => String(r[i] == null ? '' : r[i]).length)) + 2));
    const body = rows.map((r, ri) => {
      const st = ri === 0 ? ' s="1"' : (t.total && ri === rows.length - 1 ? ' s="2"' : '');
      return '<row r="' + (ri + 1) + '">' + r.map((v, ci) => {
        const ref = col(ci) + (ri + 1);
        if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + st + '><v>' + v + '</v></c>';
        if (v === '' || v == null) return st ? '<c r="' + ref + '"' + st + '/>' : '';
        return '<c r="' + ref + '"' + st + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
      }).join('') + '</row>';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
      w.map((x, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + x + '" customWidth="1"/>').join('') + '</cols><sheetData>' + body + '</sheetData></worksheet>';
  }
  /* ===== Jednostavan PDF (A4, Helvetica, tablice) bez vanjskih biblioteka =====
     doc = { title, info: [tekst...], blocks: [{h}|{p}|{table:[{head?,cells:[{t,right,bold}]}]}] } -> Uint8Array */
  const HW = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const PMAP = { 'Č': 129, 'č': 141, 'Ć': 143, 'ć': 144, 'Đ': 157, 'đ': 127, 'Š': 138, 'š': 154, 'Ž': 142, 'ž': 158, '–': 150, '—': 151, '’': 146, '‘': 145, '“': 147, '”': 148, '„': 132, '•': 149, '…': 133, '€': 128, '✓': 0x2a, '−': 45, '\u00a0': 32 };
  const PBASE = { 'Č': 'C', 'č': 'c', 'Ć': 'C', 'ć': 'c', 'Đ': 'D', 'đ': 'd', 'Š': 'S', 'š': 's', 'Ž': 'Z', 'ž': 'z' };
  const pEnc = s => Array.from(String(s == null ? '' : s)).map(ch => { if (PMAP[ch] !== undefined) return String.fromCharCode(PMAP[ch]); const k = ch.charCodeAt(0); return k >= 32 && k < 127 ? ch : k >= 160 && k < 256 ? ch : '?'; }).join('');
  const pW = (s, size, bold) => Array.from(String(s == null ? '' : s)).reduce((a, ch) => { const b = PBASE[ch] || ch, k = b.charCodeAt(0); return a + (k >= 32 && k < 127 ? HW[k - 32] : 556); }, 0) * size / 1000 * (bold ? 1.06 : 1);
  const pStr = s => '(' + pEnc(s).replace(/[\\()]/g, m => '\\' + m).replace(/[\x7f-\xff]/g, m => '\\' + m.charCodeAt(0).toString(8).padStart(3, '0')) + ')';
  /* širina, visina i broj boja JPEG slike (oznaka SOF) */
  const jpgSize = d => { if (!d || d[0] !== 0xFF || d[1] !== 0xD8) return null; let i = 2; while (i + 9 < d.length) { if (d[i] !== 0xFF) { i++; continue; } const m = d[i + 1], L = (d[i + 2] << 8) | d[i + 3]; if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: (d[i + 5] << 8) | d[i + 6], w: (d[i + 7] << 8) | d[i + 8], c: d[i + 9] }; i += 2 + L; } return null; };
  function pdfDoc(doc) {
    const W = 595, H = 842, M = 40, pages = [], imgs = []; let ops = [], y = 0;
    let newPage = () => { ops = []; pages.push(ops); y = H - M; };
    const text = (x, yy, s, size, bold, gray) => ops.push((gray ? '0.42 g ' : '0 g ') + 'BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x.toFixed(1) + ' ' + yy.toFixed(1) + ' Td ' + pStr(s) + ' Tj ET');
    const line = (x1, y1, x2, y2, g) => ops.push((g || 0.8) + ' G 0.6 w ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' m ' + x2.toFixed(1) + ' ' + y2.toFixed(1) + ' l S');
    const fit = (s, w, size, bold) => { s = String(s); if (pW(s, size, bold) <= w) return s; while (s.length > 1 && pW(s + '…', size, bold) > w) s = s.slice(0, -1); return s + '…'; };
    const wrap = (s, w, size, bold) => { const out = []; let cur = ''; String(s).split(/\s+/).forEach(word => { const t = cur ? cur + ' ' + word : word; if (pW(t, size, bold) > w && cur) { out.push(cur); cur = word; } else cur = t; }); if (cur) out.push(cur); return out; };
    const need = h => { if (y - h < M + 20) newPage(); };
    /* zaglavlje na svakoj stranici: logo lijevo, podaci tvrtke desno */
    const hdr = doc.header; let hk = -1;
    if (hdr && hdr.img) { const s = jpgSize(hdr.img); if (s) { hk = imgs.length; imgs.push({ d: hdr.img, pw: s.w, ph: s.h, cs: s.c }); } }
    if (hdr) { const nl = (hdr.lines || []).length, lh = 46, hh = Math.max(hk >= 0 ? lh : 0, nl ? 12 + 10 * (nl - 1) : 0);
      const draw0 = () => { if (hk >= 0) { const im = imgs[hk], w = lh * im.pw / im.ph; ops.push('q ' + w.toFixed(1) + ' 0 0 ' + lh + ' ' + M + ' ' + (y - lh).toFixed(1) + ' cm /Im' + hk + ' Do Q'); }
        let ty = y - 10; (hdr.lines || []).forEach((s, i) => { const sz = i ? 8 : 10, b = !i; text(W - M - pW(s, sz, b), ty, s, sz, b, !!i); ty -= i ? 10 : 12; });
        y -= hh + 8; line(M, y, W - M, y, 0.75); y -= 12; };
      const np0 = newPage; newPage = () => { np0(); draw0(); }; }
    newPage();
    text(M, y - 16, doc.title || '', 16, true); y -= 26;
    (doc.info || []).forEach(s => { text(M, y - 10, s, 10, false, true); y -= 14; });
    y -= 6; line(M, y, W - M, y, 0.6); y -= 14;
    (doc.blocks || []).forEach(b => {
      if (b.img) { const s = jpgSize(b.img); if (s) { const w = Math.min(b.w || 200, W - 2 * M), h = w * s.h / s.w; need(h + 10); const k = imgs.length; imgs.push({ d: b.img, pw: s.w, ph: s.h, cs: s.c }); ops.push('q ' + w.toFixed(1) + ' 0 0 ' + h.toFixed(1) + ' ' + M + ' ' + (y - h).toFixed(1) + ' cm /Im' + k + ' Do Q'); line(M, y - h - 2, M + w, y - h - 2, 0.6); y -= h + 8; } }
      else if (b.h) { need(72); y -= 6; text(M, y - 12, b.h, 12.5, true); y -= 20; }
      else if (b.p) { const sz = b.tx ? 10.5 : 9.5; wrap(b.p, W - 2 * M, sz).forEach(l => { need(15); text(M, y - 9, l, sz, false, !b.tx); y -= b.tx ? 14 : 13; }); y -= 2; }
      else if (b.table && b.table.length) {
        const rows = b.table, n = Math.max(...rows.map(r => r.cells.length)), sz = 9.5, pad = 6, avail = W - 2 * M;
        const wid = Array.from({ length: n }, (_, i) => Math.max(30, ...rows.map(r => r.cells[i] ? pW(r.cells[i].t, sz, r.head || r.cells[i].bold) + 2 * pad + 3 : 0)));
        const tot = wid.reduce((a, x) => a + x, 0); if (tot > avail) { const lastNum = wid.map((w, i) => rows.some(r => r.cells[i] && r.cells[i].right)); const fixed = wid.reduce((a, w, i) => a + (lastNum[i] ? w : 0), 0), flex = tot - fixed, k = Math.max(0.2, (avail - fixed) / flex); wid.forEach((w, i) => { if (!lastNum[i]) wid[i] = w * k; }); }
        const head = rows[0] && rows[0].head ? rows[0] : null;
        const drawRow = r => { need(r.head ? 34 : 16); let x = M; r.cells.forEach((cl, i) => { const w = wid[i] || 40, bold = r.head || cl.bold, s = fit(cl.t, w - 2 * pad, sz, bold); text(cl.right ? x + w - pad - pW(s, sz, bold) : x + pad, y - 11, s, sz, bold, r.head); x += w; }); y -= 16; line(M, y + 1, M + Math.min(avail, wid.reduce((a, x) => a + x, 0)), y + 1, r.head || r.foot ? 0.55 : 0.85); };
        rows.forEach((r, i) => { const before = pages.length; if (i > 0 && y - 16 < M + 20) { newPage(); if (head) drawRow(head); } if (pages.length === before || i === 0) drawRow(r); else drawRow(r); });
        y -= 10;
      }
    });
    return pdfBytes(pages, imgs, W, H, doc.title, (i, N) => '0.42 g BT /F1 8 Tf ' + M + ' 22 Td ' + pStr((doc.footer || '') + '   Stranica ' + (i + 1) + ' / ' + N) + ' Tj ET');
  }
  /* zajednički zapis PDF datoteke: stranice (popis naredbi), JPEG slike, veličina stranice, naslov i podnožje */
  function pdfBytes(pages, imgs, W, H, title, foot0) {
    const N = pages.length, objs = [], add = s => { objs.push(s); return objs.length; };
    const xo = imgs.map((m, i) => { const bin = Array.from(m.d, b => String.fromCharCode(b)).join(''); return add('<< /Type /XObject /Subtype /Image /Width ' + m.pw + ' /Height ' + m.ph + ' /ColorSpace /' + (m.cs === 1 ? 'DeviceGray' : 'DeviceRGB') + ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' + bin.length + ' >>\nstream\n' + bin + '\nendstream'); });
    const xr0 = xo.length ? ' /XObject << ' + xo.map((o, i) => '/Im' + i + ' ' + o + ' 0 R').join(' ') + ' >>' : '';
    const enc = '<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [127 /dcroat 129 /Ccaron 141 /ccaron 143 /Cacute 144 /cacute 157 /Dcroat] >>';
    const cat = add(''), pgs = add(''), f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding ' + enc + ' >>'), f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding ' + enc + ' >>');
    const kids = pages.map((p, i) => { const foot = foot0(i, N); const body = p.concat([foot]).join('\n'); const st = add('<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream'); return add('<< /Type /Page /Parent ' + pgs + ' 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >>' + xr0 + ' >> /Contents ' + st + ' 0 R >>'); });
    objs[cat - 1] = '<< /Type /Catalog /Pages ' + pgs + ' 0 R >>'; objs[pgs - 1] = '<< /Type /Pages /Kids [' + kids.map(k => k + ' 0 R').join(' ') + '] /Count ' + N + ' >>';
    const info = add('<< /Title ' + pStr(title || '') + ' /Producer (TiDy Connect) >>');
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'; const off = [];
    objs.forEach((o, i) => { off.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    const xr = out.length; out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + cat + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xr + '\n%%EOF\n';
    const u = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) u[i] = out.charCodeAt(i) & 255; return u;
  }
  /* Šihterice u PDF-u: isti raspored kao Excel predložak, A4 položeno, jedan radnik po stranici */
  function sihPdf(list, month, logo) {
    const W = 842, H = 595, M = 24, pages = [], imgs = [], y0 = +month.slice(0, 4), m0 = +month.slice(5, 7), hol = holidays(y0);
    const DN = ['Ne', 'Po', 'Ut', 'Sr', 'Če', 'Pe', 'Su'], LW = 168, TW = 46, DW = (W - 2 * M - LW - TW) / 31, RH = 16.5;
    const num = n => { n = r2(+n || 0); return String(n).replace('.', ','); };
    const sum = o => r2(Object.values(o || {}).reduce((a, x) => a + (+x || 0), 0));
    let lk = -1; if (logo) { const z = jpgSize(logo); if (z) { lk = 0; imgs.push({ d: logo, pw: z.w, ph: z.h, cs: z.c }); } }
    /* više od 10 gradilišta: nastavak na sljedećoj stranici (ponovljeno zaglavlje i dani), zbrojevi samo na zadnjoj */
    const parts = []; list.forEach(s => { const n = Math.max(1, Math.ceil(s.sites.length / 10)); for (let k = 0; k < n; k++) parts.push({ s, from: k * 10, part: k + 1, of: n }); });
    parts.forEach(({ s, from, part, of }) => {
      const ops = [], last = part === of; pages.push(ops);
      const fill = (x, y, w, h, c) => ops.push(c + ' rg ' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ' + w.toFixed(1) + ' ' + h.toFixed(1) + ' re f');
      const text = (x, y, t, size, bold, col) => ops.push((col || '0 g') + ' BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x.toFixed(1) + ' ' + y.toFixed(1) + ' Td ' + pStr(t) + ' Tj ET');
      const ctext = (x, w, y, t, size, bold, col) => text(x + (w - pW(t, size, bold)) / 2, y, t, size, bold, col);
      const fit = (t, w, size, bold) => { t = String(t); if (pW(t, size, bold) <= w) return t; while (t.length > 1 && pW(t + '…', size, bold) > w) t = t.slice(0, -1); return t + '…'; };
      let y = H - M;
      if (lk >= 0) { const im = imgs[lk], lh = 40, lw = Math.min(160, lh * im.pw / im.ph); ops.push('q ' + lw.toFixed(1) + ' 0 0 ' + (lw * im.ph / im.pw).toFixed(1) + ' ' + M + ' ' + (y - lw * im.ph / im.pw).toFixed(1) + ' cm /Im0 Do Q'); }
      ctext(M, W - 2 * M, y - 18, 'EVIDENCIJA RADNOG VREMENA', 15, true);
      y -= 58; text(M, y, 'IME I PREZIME:', 9, false, '0.42 g'); text(M + 74, y, fit(s.name + (of > 1 ? ' (stranica ' + part + '/' + of + ')' : ''), 330, 12, true), 12, true);
      const mw = pW(s.mjesec, 12, true); text(W - M - mw - 92, y, 'MJESEC I GODINA:', 9, false, '0.42 g'); text(W - M - mw, y, s.mjesec, 12, true);
      y -= 10;
      const xD = d => M + LW + (d - 1) * DW, xT = M + LW + 31 * DW, rows = [];
      const wk = d => { const w = new Date(Date.UTC(y0, m0 - 1, d)).getUTCDay(); return w === 0 || w === 6 || hol.has(month + '-' + pad(d)); };
      let tot = 0;
      const sites = s.sites.slice(from, from + 10); while (sites.length < 10) sites.push({ name: '', d: {} }); s.sites.slice(0, from).forEach(st => { tot += sum(st.d); });
      rows.push({ k: 'dan' }, { k: 'tj' }, { k: 'hdr', l: 'NAZIV GRADILIŠTA' });
      sites.forEach(st => { const t = sum(st.d); tot += t; rows.push({ l: st.name, d: st.d, t: st.name ? t : null }); });
      if (last) {
      [['SLOBODNI DAN', s.sd], ['PRAZNIK', s.pr], ['GODIŠNJI', s.go], ['BOLOVANJE', s.bo]].forEach(([l, o]) => { const t = sum(o); tot += t; rows.push({ l, d: o, t: Object.keys(o || {}).length ? t : null, sd: l === 'SLOBODNI DAN' }); });
      tot += +s.prijenos || 0; tot -= +s.prijenosOut || 0; tot = r2(tot);
      const ot = s.fond === null || s.fond === undefined || tot - s.fond < 1 ? 0 : r2(tot - s.fond); /* naučnik: svi sati su redovni rad */
      rows.push({ l: 'PRIJENOS SATI IZ PROŠLOG MJESECA:', t: s.prijenos ? s.prijenos : null, sum: 1 }, { l: 'PRIJENOS SATI U SLIJEDEĆI MJESEC:', t: s.prijenosOut ? s.prijenosOut : null, sum: 1 },
        { l: 'REDOVNI RAD', t: tot, sum: 1, b: 1 }, { l: 'FOND SATI ZA MJESEC', t: s.fond === null || s.fond === undefined ? null : s.fond, sum: 1 }, { l: 'PREKOVREMENI SATI', t: ot, sum: 1, b: 1 },
        { l: 'TOPLI OBROK (VLASTITI TROŠAK)', d: s.obrok, t: sum(s.obrok) }, { l: 'TERENSKI DODATAK', d: s.teren, t: sum(s.teren) });
      }
      const top = y;
      /* pozadine: vikendi i praznici sivo, slobodni dani crveno, dani izvan mjeseca tamnije */
      for (let d = 1; d <= 31; d++) { const x = xD(d), h = rows.length * RH;
        if (d > s.dana) fill(x, top - h, DW, h, '0.82 0.82 0.82');
        else if (wk(d)) fill(x, top - h, DW, h, '0.93 0.93 0.93');
        if (d <= s.dana && s.sd && s.sd[d] !== undefined) fill(x, top - 2 * RH, DW, 2 * RH, '1 0.62 0.62'); }
      rows.forEach((r, i) => { const yt = top - i * RH, yb = yt - RH, ty = yb + 4.2;
        if (r.k === 'dan') { fill(M, yb, LW, RH, '0.85 0.89 0.95'); fill(xT, yb, TW, RH, '0.85 0.89 0.95'); for (let d = 1; d <= s.dana; d++) fill(xD(d), yb, DW, RH, s.sd && s.sd[d] !== undefined ? '1 0.62 0.62' : '0.85 0.89 0.95'); text(M + 4, ty, 'Dan u mjesecu:', 8, true); for (let d = 1; d <= s.dana; d++) ctext(xD(d), DW, ty, String(d), 8, true); ctext(xT, TW, ty, 'Ukupno', 8, true); return; }
        if (r.k === 'tj') { for (let d = 1; d <= s.dana; d++) ctext(xD(d), DW, ty, DN[new Date(Date.UTC(y0, m0 - 1, d)).getUTCDay()], 6.5, false, '0.35 g'); return; }
        if (r.k === 'hdr') { fill(M, yb, LW, RH, '0.85 0.89 0.95'); text(M + 4, ty, r.l, 8, true); return; }
        if (r.sum) fill(M, yb, LW, RH, '0.96 0.96 0.96');
        if (r.b) fill(xT, yb, TW, RH, '0.85 0.89 0.95');
        if (r.l) text(M + 4, ty, fit(r.l, LW - 8, 7.5, !!r.sum), 7.5, !!r.sum);
        Object.entries(r.d || {}).forEach(([d, v]) => { if (+d <= s.dana) ctext(xD(+d), DW, ty, num(v), 7.5, false, r.sd ? '0.75 0 0 rg' : '0 g'); });
        if (r.t !== null && r.t !== undefined) ctext(xT, TW, ty, num(r.t), 8, true); });
      /* mreža */
      const bot = top - rows.length * RH; let g = '0.55 G 0.4 w';
      rows.forEach((r, i) => { g += ' ' + M + ' ' + (top - i * RH).toFixed(1) + ' m ' + (W - M) + ' ' + (top - i * RH).toFixed(1) + ' l'; });
      g += ' ' + M + ' ' + bot.toFixed(1) + ' m ' + (W - M) + ' ' + bot.toFixed(1) + ' l';
      const vl = [M, M + LW].concat(Array.from({ length: 31 }, (_, d) => xD(d + 2))).concat([W - M]);
      vl.forEach(x => { g += ' ' + x.toFixed(1) + ' ' + top.toFixed(1) + ' m ' + x.toFixed(1) + ' ' + bot.toFixed(1) + ' l'; });
      ops.push(g + ' S');
      ops.push('0 G 1 w ' + M + ' ' + bot.toFixed(1) + ' ' + (W - 2 * M) + ' ' + (top - bot).toFixed(1) + ' re S');
      const yp = bot - 34; text(M, yp, 'Potpis radnika: ______________________________', 9); text(W - M - 260, yp, 'Potpis odgovorne osobe: ______________________', 9);
    });
    if (!pages.length) pages.push([]);
    return pdfBytes(pages, imgs, W, H, 'Šihterice ' + month, (i, N) => '0.42 g BT /F1 7 Tf ' + M + ' 12 Td ' + pStr('TiDy Connect   Stranica ' + (i + 1) + ' / ' + N) + ' Tj ET');
  }
  function xlsxFile(sheets) {
    const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const used = new Set(), names = sheets.map((s, i) => { let n = s.name.replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 31) || 'List' + (i + 1), k = 2; const b = n;
      while (used.has(n.toLowerCase())) n = b.slice(0, 31 - String(k).length - 1) + ' ' + (k++); used.add(n.toLowerCase()); return n; });
    return zip([
      { name: '[Content_Types].xml', data: H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
      { name: '_rels/.rels', data: H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: H + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + names.map((n, i) => '<sheet name="' + esc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: H + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDE7C8"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' }
    ].concat(sheets.map((s, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s) }))));
  }

  /* ---- jezgra nad bazom ---- */
  /* ---- NARUČI MATERIJAL: jedinične mjere, PDF narudžbe i ukupna lista (dijele server, preglednik i demo) ---- */
  const NM_JM = ['kom', 'm', 'm²', 'm³', 'kg', 't', 'l', 'pak', 'vreća', 'kutija', 'rola', 'paleta', 'set', 'par'];
  const nmNum = v => String(Math.round(v * 1000) / 1000).replace('.', ',');
  const nmDt = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + '. ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  const nmDoc = o => ({ title: 'Narudžba materijala – ' + o.site, footer: 'TiDy Connect – narudžba materijala',
    info: ['Naručio: ' + (o.name || ''), 'Primatelj: ' + (o.adminName || ''), 'Gradilište: ' + o.site, (o.status === 'sent' ? 'Poslano: ' + nmDt(o.sentTs) : 'Nije poslano (spremljeno ' + nmDt(o.updated || o.ts) + ')')].concat(o.izm && o.izm.length ? ['IZMIJENJENA narudžba, zadnja izmjena: ' + nmDt(o.izm[o.izm.length - 1].ts)] : []),
    blocks: [{ table: [{ head: true, cells: [{ t: 'R. br.', right: true }, { t: 'Materijal' }, { t: 'Količina', right: true }, { t: 'Jed. mjera' }] }].concat(o.items.map((it, i) => ({ cells: [{ t: (i + 1) + '.', right: true }, { t: it.naziv }, { t: nmNum(it.kol), right: true }, { t: it.jm }] }))) }] });
  /* zbroj istog materijala (naziv bez obzira na velika/mala slova) u istoj jediničnoj mjeri */
  const nmTotal = list => { const m = new Map(); list.forEach(o => o.items.forEach(it => { const k = it.naziv.trim().toLocaleLowerCase('hr') + '|' + it.jm; const x = m.get(k) || { naziv: it.naziv.trim(), jm: it.jm, kol: 0, n: 0 }; x.kol += it.kol; x.n++; m.set(k, x); })); return [...m.values()].sort((a, b) => a.naziv.localeCompare(b.naziv, 'hr') || a.jm.localeCompare(b.jm, 'hr')); };
  /* ---- SERVIS – RADNI NALOZI: statusi i PDF radnog naloga sa zapisnikom (dijele server, preglednik i demo) ---- */
  /* podaci tvrtke u zaglavlju dokumenata (uređuju se u Postavkama) */
  const TVRTKA = ['naziv', 'adresa', 'oib', 'tel', 'email', 'web', 'iban'];
  const SV_ST = { open: 'Zadano', done: 'Izvršeno – čeka pregled', closed: 'Pregledano', cancelled: 'Otkazano' };
  const SV_STANJE = { ok: 'Ispravno, servis završen', dalje: 'Potrebna dodatna intervencija' };
  const svDm = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) + '.' : '';
  const svPar = (h, t) => [{ h }].concat(String(t || '').split(/\n+/).map(s => s.trim()).filter(Boolean).map(p => ({ p, tx: true })));
  const svHeader = f => f ? { img: f.logo || null, lines: [f.naziv, f.adresa, f.oib ? 'OIB: ' + f.oib : '', [f.tel ? 'Tel: ' + f.tel : '', f.email ? 'E-mail: ' + f.email : ''].filter(Boolean).join(' · '), f.web, f.iban ? 'IBAN: ' + f.iban : ''].filter(Boolean) } : null;
  const svDoc = (o, potpis, firma) => {
    const z = o.zap, kv = (k, v) => ({ cells: [{ t: k, bold: true }, { t: v || '–' }] });
    const info = ['Broj naloga: ' + o.broj + (o.hitno ? ' · HITNO' : ''), 'Zadao: ' + (o.byName || '') + ', ' + nmDt(o.ts), 'Radnici: ' + (o.uidNames || []).join(', '), 'Status: ' + (SV_ST[o.status] || o.status)];
    const bl = [{ h: 'Radni nalog' }, { table: [kv('Naručitelj', o.klijent), kv('Adresa / lokacija', o.adresa), kv('Kontakt', o.kontakt), kv('E-mail naručitelja', o.email), kv('Rok izvršenja', svDm(o.rok))] }].concat(svPar('Opis kvara / zadatak', o.opis));
    if (z) {
      bl.push({ h: 'Zapisnik o izvršenom servisu' }, { table: [kv('Izvršio', z.byName), kv('Datum izvršenja', svDm(z.datum)), kv('Utrošeno sati', nmNum(z.sati) + ' h'), kv('Stanje nakon servisa', SV_STANJE[z.stanje] || ''), kv('Radove potvrdio', z.potvrdio), kv('Potpis naručitelja', z.potpis ? 'da' : 'ne'), kv('Zapisnik poslan', nmDt(z.ts)), kv('Fotografija', String((z.files || []).length))] });
      bl.push(...svPar('Opis izvedenih radova', z.radovi));
      if (z.items && z.items.length) bl.push({ h: 'Ugrađeni materijal i rezervni dijelovi' }, { table: [{ head: true, cells: [{ t: 'R. br.', right: true }, { t: 'Materijal' }, { t: 'Količina', right: true }, { t: 'Jed. mjera' }] }].concat(z.items.map((it, i) => ({ cells: [{ t: (i + 1) + '.', right: true }, { t: it.naziv }, { t: nmNum(it.kol), right: true }, { t: it.jm }] }))) });
      if (z.materijal) bl.push(...svPar(z.items && z.items.length ? 'Ostali materijal' : 'Ugrađeni materijal i rezervni dijelovi', z.materijal));
      if (z.napomena) bl.push(...svPar('Napomena / preporuka', z.napomena));
      if (z.potpis && potpis) bl.push({ h: 'Potpis naručitelja' }, { img: potpis, w: 220 }, { p: (z.potvrdio || '') + ', ' + svDm(z.datum), tx: true });
      if (o.pregled) bl.push({ p: 'Pregledao: ' + (o.pregled.name || '') + ', ' + nmDt(o.pregled.ts) });
    }
    if (o.status === 'cancelled' && o.cancel) bl.push({ h: 'Nalog je otkazan' }, { p: (o.cancel.name || '') + ', ' + nmDt(o.cancel.ts) + (o.cancel.note ? ' – ' + o.cancel.note : '') });
    return { title: 'Radni nalog ' + o.broj + ' – ' + o.klijent, footer: ((firma && firma.naziv) || 'TiDy Connect') + ' – servis, radni nalog ' + o.broj, info, blocks: bl, header: svHeader(firma) };
  };
  /* INVENTARNI BROJ ALATA: SA-001, SA-002… redom unosa; db.alatZadnji pamti zadnji dodijeljeni broj, pa se broj obrisanog alata ne dodjeljuje ponovno.
     Alati bez broja (uneseni prije ove izmjene) dobivaju ga redom unosa. */
  const alInvBr = n => 'SA-' + String(n).padStart(3, '0');
  function alInv(db) {
    if (!Array.isArray(db.alati)) return; let n = +db.alatZadnji || 0;
    db.alati.forEach(o => { const m = /^SA-(\d+)$/.exec(o.inv || ''); if (m) n = Math.max(n, +m[1]); });
    db.alati.filter(o => !o.inv).sort((a, b) => a.ts - b.ts).forEach(o => { o.inv = alInvBr(++n); });
    db.alatZadnji = n;
  }
  function Core(db) {
    db.requests = db.requests || []; if (!Array.isArray(db.servisi)) db.servisi = []; if (!db.svZadnji || typeof db.svZadnji !== 'object') db.svZadnji = {}; if (!Array.isArray(db.alati)) db.alati = []; if (!Array.isArray(db.alatZah)) db.alatZah = []; if (!Array.isArray(db.alatIzd)) db.alatIzd = []; if (!Array.isArray(db.alatGrupe)) db.alatGrupe = []; alInv(db);
    db.prijenos = db.prijenos || {}; db.prijenosOut = db.prijenosOut || {}; db.prijenosOutTs = db.prijenosOutTs || {};
    db.slreq = db.slreq || []; if (!Array.isArray(db.bezUnosa)) db.bezUnosa = [];
    db.godisnji = db.godisnji || {}; db.gorq = db.gorq || []; db.obav = db.obav || []; db.poruke = db.poruke || []; db.sitereq = db.sitereq || []; db.siteNews = db.siteNews || []; db.inboxDel = db.inboxDel || {}; db.otpremnice = db.otpremnice || []; db.otpSites = db.otpSites || [];
    const dfmt = d => d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) + '.';
    /* radni dani (pon-pet, bez praznika) od-do, najvise 92 dana; null = neispravan raspon */
    function rangeDates(from, to) {
      const ok = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
      if (!ok(from) || (to && !ok(to))) return null; to = to || from; if (to < from) return null;
      const out = [], a = Date.parse(from + 'T00:00:00Z'), b = Date.parse(to + 'T00:00:00Z'); if ((b - a) / 864e5 > 92) return null;
      for (let t = a; t <= b; t += 864e5) { const ds = iso(t), w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6 && !holidays(+ds.slice(0, 4)).has(ds)) out.push(ds); }
      return out;
    }
    const goDates = uid => new Set(db.gorq.filter(q => q.uid === uid && q.status === 'approved').flatMap(q => q.dates));
    function goStats(uid, year) {
      const g = db.godisnji[uid + '|' + year] || {}, used = new Set(db.entries.filter(e => e.uid === uid && vr(e) === 'Godišnji odmor' && e.date.startsWith(String(year))).map(e => e.date)).size;
      const ukupno = +g.ukupno || 0, pocetno = +g.pocetno || 0, isk = pocetno + used;
      return { year: +year, ukupno, pocetno, iskoristeno: isk, preostalo: ukupno - isk };
    }
    const missingDays = (uid, month) => { const bu = buDates(uid), have = new Set(db.entries.filter(e => e.uid === uid && e.date.startsWith(month)).map(e => e.date).concat([...bu])), u = db.users.find(x => x.id === uid); if (u && u.nau) return []; return weekdays(month).filter(d => !have.has(d)); }; /* naučnik ne mora imati unos za svaki radni dan */
    /* until: zadnji datum na koji se obavijest odnosi; dan poslije više se ne prikazuje na početnoj stranici */
    const notify = (uid, text, until) => { db.obav.push({ id: Math.random().toString(36).slice(2) + Date.now().toString(36), uid, text, ts: Date.now(), read: false, until: until || '' }); if (Core.onNotify) Core.onNotify(uid, text); };
    /* DAN BEZ UNOSA: administrator radniku odobri dan za koji se ništa ne upisuje (db.bezUnosa {id,uid,date,note,ts,by}).
       Taj dan radnik ne može odabrati za unos, ne traži se za završetak mjeseca i nije na popisu Radnici bez unosa.
       Preskaču se dani koji već imaju unos, već su označeni ili su u završenom mjesecu. */
    const buDates = uid => new Set(db.bezUnosa.filter(x => x.uid === uid).map(x => x.date));
    /* fond sati radnika: dani bez unosa ne broje se u fond (fond = radni dani bez dana bez unosa × 8 h) */
    const fondU = (uid, month) => { const f = fond(month), bu = buDates(uid), n = weekdays(month).filter(d => bu.has(d)).length; return { dani: f.dani - n, dnevno: f.dnevno, sati: (f.dani - n) * f.dnevno, bu: n }; };
    function buGrupa(by, b) {
      let dates;
      if (Array.isArray(b.dates)) { dates = [...new Set(b.dates.map(String))].filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s)).sort(); if (!dates.length || dates.length > 92) return 'Neispravni datumi.'; }
      else { dates = rangeDates(String(b.from || ''), b.to ? String(b.to) : ''); if (!dates) return 'Neispravan raspon datuma (najviše 92 dana).'; if (!dates.length) return 'Odabrani datumi nisu radni dani.'; }
      const ids = [...new Set(Array.isArray(b.uids) ? b.uids : [])].filter(id => db.users.some(u => u.id === id && u.role === 'user' && !u.deleted));
      if (!ids.length) return 'Odaberite barem jednog radnika.';
      const note = String(b.note || '').trim().slice(0, 200), now = Date.now(); let radnika = 0, dana = 0, presk = 0;
      ids.forEach(id => {
        const got = [], bu = buDates(id);
        dates.forEach(d => {
          if (bu.has(d) || db.closed.includes(id + '|' + d.slice(0, 7)) || db.entries.some(e => e.uid === id && e.date === d)) { presk++; return; }
          db.bezUnosa.push({ id: Math.random().toString(36).slice(2) + now.toString(36) + got.length, uid: id, date: d, note, ts: now, by }); got.push(d);
        });
        if (!got.length) return; radnika++; dana += got.length;
        notify(id, 'Administrator je ' + (got.length === 1 ? 'dan ' + dfmt(got[0]) + ' označio kao dan bez unosa' : 'dane ' + (got.length <= 5 ? got.map(dfmt).join(', ') : dfmt(got[0]) + ' – ' + dfmt(got[got.length - 1])) + ' (' + got.length + ' dana) označio kao dane bez unosa') + (note ? ' – ' + note : '') + '. Za ' + (got.length === 1 ? 'taj dan' : 'te dane') + ' ništa ne upisujete.', got[got.length - 1] < todayIso() ? todayIso() : got[got.length - 1]);
      });
      if (!dana) return 'Ništa nije označeno: odabrani dani već imaju unos, već su dani bez unosa ili su u završenom mjesecu.';
      return { ok: 1, radnika, dana, presk };
    }
    function buDelete(id) {
      const i = db.bezUnosa.findIndex(x => x.id === id); if (i < 0) return 'Dan bez unosa nije pronađen.';
      const x = db.bezUnosa[i]; if (db.closed.includes(x.uid + '|' + x.date.slice(0, 7))) return 'Radnik je završio taj mjesec. Najprije ponovno otvorite mjesec.';
      db.bezUnosa.splice(i, 1); notify(x.uid, 'Administrator je poništio dan bez unosa ' + dfmt(x.date) + ' Za taj dan upišite unos u ŠIHTERICU.', x.date < todayIso() ? todayIso() : x.date); return null;
    }
    const approval = (uid, date, ex) => db.slreq.find(q => q.uid === uid && q.status === 'approved' && q.date === date && (!q.entryId || q.entryId === ex));
    /* PRIJENOS SATI ZA SLOBODAN DAN: prijenos iz prošlog mjeseca = prijenos u sljedeći mjesec prethodnog mjeseca (automatski),
       osim ako ga administrator upiše ručno (db.prijenos). Prijenos u sljedeći mjesec = višak sati za slobodan dan na kraju mjeseca,
       osim ako ga administrator upiše ručno (db.prijenosOut). Lanac kreće od prvog mjeseca u kojem radnik ima unos ili ručni prijenos. */
    const hasK = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const nextM = m => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) + 1; if (mo > 12) { y++; mo = 1; } return y + '-' + pad(mo); };
    /* automatski prijenos u sljedeći mjesec je 0 do zadnjeg dana mjeseca, a tada se računa višak sati za slobodan dan */
    /* RUČNO STANJE (19.11.2026.): administratorov upis u „Prijenos u sljedeći mjesec” je stanje sati za slobodan dan u trenutku upisa (db.prijenosOutTs);
       dalje se broji normalno: + razlika bank-a između sadašnjih unosa i unosa koji su postojali u trenutku upisa (novi dani >= 9 h +1, novi slobodni dani −8) */
    const manOut = (uid, m, ents) => { const k = uid + '|' + m, T = +db.prijenosOutTs[k] || 0; ents = ents || db.entries.filter(e => e.uid === uid);
      return r2(+db.prijenosOut[k] + bank(ents, m, 0) - bank(ents.filter(e => (e.ts || 0) <= T), m, 0)); };
    /* NADOPUNA DO FONDA (19.11.2026.): na kraju mjeseca (od zadnjeg dana) manjak redovnog rada do mjesečnog fonda uzima se prvo iz sati za slobodan dan, zatim iz prekovremenih,
       a u prijenos u sljedeći mjesec ide ostatak (najviše do 0, ne u minus). Redovni rad = svi sati + prijenos iz prošlog − prijenos u sljedeći (kao šihterica). Naučnik nema fond. */
    /* RUČNO VIŠE OD IZRAČUNA (2.12.2026.): ako administrator ručno upiše prijenos u sljedeći mjesec veći od automatski izračunatih sati za slobodan dan (A = bank),
       razlika se uzima iz prekovremenih sati tog mjeseca (najviše koliko ih ostane nakon nadopune do fonda); manji ručni upis ostavlja ostatak u redovnom radu, pa raste prekovremeni */
    const endOut = (uid, ents, m, inn, S, A) => { const u = db.users.find(x => x.id === uid) || {}; if (u.nau || S <= 0 || m < '2026-11') return r2(S); /* od studenog 2026., raniji mjeseci ostaju kako su obračunati */
      /* redoslijed: manjak se prvo pokriva iz sati za slobodan dan (najviše do 0), a tek onda iz prekovremenih (sati iznad dnevne granice, otMap);
         zato se manjak računa bez prekovremenih, a ostatak manjka ostaje pokriven prekovremenima jer su oni već u redovnom radu (ot = redovni − fond) */
      const me = ents.filter(e => e.date.startsWith(m)), h = me.reduce((a, e) => a + hrs(e), 0), om = otMap(me), dh = {}, dot = {}; let otx = 0;
      /* 9. sat dana s >= 9 h već je u satima za slobodan dan; kad je on ujedno prekovremeni (petak, vikend, rad na praznik), ne broji se dvaput, inače nastaje umjetni manjak do fonda (2.12.2026.) */
      me.forEach(e => { const v = vr(e); if (v === 'Slobodan dan' || NERAD.includes(v)) return; dh[e.date] = (dh[e.date] || 0) + (+e.hours || 0); dot[e.date] = (dot[e.date] || 0) + (om.get(e.id) || 0); });
      Object.keys(dot).forEach(d => { otx += dh[d] >= 9 && dh[d] - dot[d] < 9 ? Math.max(0, dot[d] - 1) : dot[d]; });
      const base = h - otx + inn, fnd = fondU(uid, m).sati, def = fnd - (base - S), old = def > 0 ? S - Math.min(def, S) : S;
      /* ručni višak iznad izračuna (ex) smije uzeti samo prekovremene koji ostanu nakon nadopune do fonda; nepokriveni dio se ne prenosi */
      const ex = A === undefined ? 0 : Math.max(0, S - A), otFree = Math.max(0, otx - Math.max(0, fnd - base));
      return r2(Math.min(S, old + Math.min(ex, otFree))); };
    const outOf = (uid, ents, m, inn, today) => { const k = uid + '|' + m, end = today >= m + '-' + pad(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate());
      if (hasK(db.prijenosOut, k)) { const S = manOut(uid, m, ents); return end ? endOut(uid, ents, m, inn, S, r2(bank(ents, m, inn))) : S; }
      return end ? endOut(uid, ents, m, inn, r2(bank(ents, m, inn))) : 0; };
    function prChain(uid, m) {
      const ents = db.entries.filter(e => e.uid === uid), p = uid + '|';
      let f = null; ents.forEach(e => { const x = e.date.slice(0, 7); if (!f || x < f) f = x; });
      Object.keys(db.prijenos).concat(Object.keys(db.prijenosOut)).forEach(k => { if (k.startsWith(p)) { const x = k.slice(p.length); if (!f || x < f) f = x; } });
      const res = { in: 0, inRucno: hasK(db.prijenos, p + m), out: 0, outRucno: hasK(db.prijenosOut, p + m) };
      let carry = 0, cur = f;
      if (!f || m < f) cur = m;
      for (let n = 0; n < 1200; n++) {
        const k = p + cur, inn = hasK(db.prijenos, k) ? +db.prijenos[k] : (f && cur > f ? carry : 0);
        const out = outOf(uid, ents, cur, inn, todayIso());
        if (cur === m) { res.in = r2(inn); res.out = r2(out); return res; }
        carry = out; cur = nextM(cur);
      }
      return res;
    }
    const pr = (uid, m) => prChain(uid, m).in;
    const prOut = (uid, m) => { const c = prChain(uid, m); return { v: c.out, rucno: c.outRucno }; };
    /* stanje sati za slobodan dan u mjesecu: ručno upisan prijenos u sljedeći mjesec ima prednost pred izračunom */
    const stanje = (uid, m, ents) => hasK(db.prijenosOut, uid + '|' + m) ? manOut(uid, m, ents) : bank(ents || db.entries.filter(e => e.uid === uid), m, pr(uid, m));
    const prOutMap = uids => { const o = {}; Object.keys(db.prijenosOut).forEach(k => { const [uid, m] = k.split('|'); if (uids.includes(uid)) o[k] = manOut(uid, m); }); return o; };
    /* učinkoviti prijenosi za klijenta: svaki mjesec od prvog do sljedećeg mjeseca */
    function prMap(uids, today) {
      const out = {}, last = nextM(today.slice(0, 7));
      uids.forEach(uid => { const p = uid + '|'; let f = null; db.entries.forEach(e => { if (e.uid === uid) { const x = e.date.slice(0, 7); if (!f || x < f) f = x; } });
        Object.keys(db.prijenos).concat(Object.keys(db.prijenosOut)).forEach(k => { if (k.startsWith(p)) { const x = k.slice(p.length); if (!f || x < f) f = x; } });
        if (!f) return; const ents = db.entries.filter(e => e.uid === uid); let carry = 0;
        for (let cur = f, n = 0; cur <= last && n < 1200; cur = nextM(cur), n++) { const k = p + cur, inn = hasK(db.prijenos, k) ? +db.prijenos[k] : (cur > f ? carry : 0);
          if (inn) out[k] = r2(inn); carry = outOf(uid, ents, cur, inn, today); } });
      return out;
    }
    /* do kojeg datuma radnik vidi zahtjev koji je administrator obrisao (sl: dan, go: zadnji dan, mj: kraj mjeseca, gr: 30 dana od brisanja) */
    const zhDo = (k, q) => k === 'slreq' ? q.date : k === 'gorq' ? q.dates[q.dates.length - 1] : k === 'requests' ? q.month + '-' + pad(new Date(Date.UTC(+q.month.slice(0, 4), +q.month.slice(5, 7), 0)).getUTCDate()) : ymdOf((q.adel ? q.adel.ts : Date.now()) + 30 * 864e5);
    const nameOf = id => (db.users.find(u => u.id === id) || {}).name || '?';
    /* Pošta radnika: primljene poruke i obavijesti te poslani zahtjevi, najnovije prvo. Zapisi se nikad ne brišu, samo skrivaju za tog radnika
       (db.inboxDel[uid]): ručno gumbom ✕ i automatski početkom mjeseca (inboxClean) – tada ostaje samo 5 najnovijih. */
    const ymdOf = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    const ymOf = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
    function inbox(uid) {
      const del = new Set(db.inboxDel[uid] || []), L = [], st = q => ({ status: q.status, note: q.note || '', decided: q.decided || 0, changed: !!q.changed });
      db.poruke.filter(p => p.to.includes(uid)).forEach(p => L.push({ k: 'po', id: p.id, ts: p.ts, t: 'Poruka administratora', text: p.text, files: p.files || [], from: nameOf(p.from), read: p.reads[uid] || 0 }));
      db.obav.filter(o => o.uid === uid).forEach(o => L.push({ k: 'ob', id: o.id, ts: o.ts, t: 'Obavijest', text: o.text, read: o.read ? 1 : 0 }));
      db.slreq.filter(q => q.uid === uid).forEach(q => L.push({ k: 'sl', id: q.id, ts: q.ts, t: 'Zahtjev za slobodan dan', text: dfmt(q.date) + (q.reason ? ' – ' + q.reason : ''), ...st(q) }));
      db.gorq.filter(q => q.uid === uid && q.source !== 'admin').forEach(q => L.push({ k: 'go', id: q.id, ts: q.ts, t: 'Zahtjev za godišnji odmor', text: (q.dates.length === 1 ? dfmt(q.dates[0]) : dfmt(q.dates[0]) + ' – ' + dfmt(q.dates[q.dates.length - 1]) + ' (' + q.dates.length + ' dana)') + (q.reason ? ' – ' + q.reason : ''), ...st(q) }));
      db.requests.filter(q => q.uid === uid).forEach(q => L.push({ k: 'mj', id: q.id, ts: q.ts, t: 'Zahtjev za ponovno otvaranje mjeseca', text: q.month.slice(5) + '.' + q.month.slice(0, 4) + '.' + (q.reason ? ' – ' + q.reason : ''), ...st(q) }));
      db.sitereq.filter(q => q.uid === uid).forEach(q => L.push({ k: 'gr', id: q.id, ts: q.ts, t: 'Zahtjev za novo gradilište', text: q.text, ...st(q) }));
      const items = L.filter(x => !del.has(x.k + '|' + x.id)).sort((a, b) => b.ts - a.ts);
      return { items, unread: items.filter(x => (x.k === 'po' || x.k === 'ob') && !x.read).length };
    }
    /* Automatsko čišćenje pošte na kraju mjeseca: od stavki iz prijašnjih mjeseci ostaje samo 5 najnovijih (ukupno). Vraća broj skrivenih. */
    function inboxClean(uid) {
      const cur = ymOf(Date.now()), l = db.inboxDel[uid] = db.inboxDel[uid] || []; let n = 0;
      inbox(uid).items.forEach((x, i) => { if (i >= 5 && ymOf(x.ts) < cur) { l.push(x.k + '|' + x.id); n++; } });
      if (l.length > 1000) l.splice(0, l.length - 1000); return n;
    }
    /* OTPREMNICE: fotografije su zasebne datoteke (ime počinje oznakom radnika), u bazi je samo zapis */
    const otpKey = id => String(id).replace(/[^0-9a-z]/gi, '').slice(0, 8).toLowerCase();
    const otpName = f => /^u-[0-9a-z]{1,8}-[0-9a-z]{6,24}\.jpg$/.test(f);
    const otpOwn = (uid, f) => otpName(f) && f.startsWith('u-' + otpKey(uid) + '-');
    function otpCheck(u, b, exists) {
      const files = [...new Set(Array.isArray(b.files) ? b.files.map(String) : [])], site = String(b.site || '').trim(), date = String(b.date || '');
      if (!files.length) return 'Fotografirajte otpremnicu.';
      if (files.length > 10) return 'Najviše 10 fotografija po otpremnici.';
      if (files.some(f => !otpOwn(u.id, f) || !exists(f))) return 'Fotografija nije pronađena. Pošaljite ponovno.';
      if (site !== OTP_ADMIN && !(db.sites || []).includes(site)) return 'Odaberite gradilište s popisa.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayIso()) return 'Neispravan datum (ne može biti u budućnosti).';
      return { id: Math.random().toString(36).slice(2) + Date.now().toString(36), uid: u.id, site: site === OTP_ADMIN ? '' : site, date, note: String(b.note || '').trim().slice(0, 300), files, ts: Date.now(), adminSite: {}, pitanja: [] };
    }
    /* radnik može odabrati "Odluka administratora" (site ostaje prazan); administrator gradilište mijenja po fotografiji (adminSite[f]),
       a ručno upisana gradilišta vrijede samo u Otpremnicama (db.otpSites), ne i u ostatku aplikacije */
    const OTP_ADMIN = '__admin__';
    const otpSite = (o, f) => ((o.adminSite || {})[f]) || o.site || '';
    const otpList = (u, od, dO, adm = u.role === 'admin') => db.otpremnice.filter(o => (adm ? ((!od || o.date >= od) && (!dO || o.date <= dO)) : o.uid === u.id)).sort((x, y) => y.ts - x.ts).slice(0, adm ? 5000 : 30)
      .map(o => ({ ...o, adminSite: o.adminSite || {}, pitanja: o.pitanja || [], name: nameOf(o.uid) }));
    /* otpremnice se zajedno s fotografijama brišu OTP_DANA dana nakon slanja; vraća datoteke za brisanje */
    const OTP_DANA = 60;
    function otpExpire(now) { const old = db.otpremnice.filter(o => now - o.ts > OTP_DANA * 864e5); if (!old.length) return []; db.otpremnice = db.otpremnice.filter(o => !old.includes(o)); return old.flatMap(o => o.files); }
    const otpSitesAll = () => [...new Set((db.sites || []).concat(db.otpSites))].sort((a, b) => a.localeCompare(b, 'hr'));
    /* NARUČI MATERIJAL: radnik šalje popis materijala odabranom primatelju (administrator ili radnik s pravom 'nm') */
    const canG = (u, g) => !!u && (u.role === 'admin' || ((u.role === 'user' || u.role === 'vod') && !u.disabled && !u.deleted && Array.isArray(u.prava) && u.prava.includes(g)));
    const nmPrimatelji = () => db.users.filter(u => !u.deleted && !u.disabled && !u.purged && canG(u, 'nm')).map(u => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, 'hr'));
    /* prijedlozi naziva materijala iz svih narudžbi (samo naziv i najčešća jedinična mjera, bez ostalih podataka o narudžbama);
       bez obzira na velika/mala slova, bez duplikata, prvo nazivi koji počinju upisanim tekstom, zatim ostali, svaka skupina abecedno */
    function nmNazivi(q, max = 12) {
      const t = String(q || '').trim().toLocaleLowerCase('hr'); if (t.length < 3) return [];
      const m = new Map();
      for (const it of db.narudzbe.flatMap(o => o.items || []).concat((db.servisi || []).flatMap(o => o.zap && o.zap.items || []))) {
        const n = String(it.naziv || '').trim(), k = n.toLocaleLowerCase('hr'); if (!n || !k.includes(t)) continue;
        const r = m.get(k) || { k, n: new Map(), j: new Map() }; r.n.set(n, (r.n.get(n) || 0) + 1); if (it.jm) r.j.set(it.jm, (r.j.get(it.jm) || 0) + 1); m.set(k, r);
      }
      const top = mp => [...mp].sort((a, b) => b[1] - a[1])[0];
      return [...m.values()].map(r => ({ naziv: top(r.n)[0], jm: r.j.size ? top(r.j)[0] : '', p: r.k.startsWith(t) ? 0 : 1 }))
        .sort((a, b) => a.p - b.p || a.naziv.localeCompare(b.naziv, 'hr', { sensitivity: 'base', numeric: true })).slice(0, max).map(({ naziv, jm }) => ({ naziv, jm }));
    }
    function nmSave(u, b) {
      const site = String(b.site || '').trim(), items = Array.isArray(b.items) ? b.items : [];
      const old = b.id ? db.narudzbe.find(x => x.id === b.id && x.uid === u.id) : null, adminId = old && old.status === 'sent' ? old.adminId : String(b.adminId || '');
      if (!(old && old.status === 'sent') && !nmPrimatelji().some(x => x.id === adminId)) return 'Odaberite administratora kojem šaljete narudžbu.';
      if (!(db.sites || []).includes(site)) return 'Odaberite gradilište s popisa.';
      if (!items.length) return 'Dodajte barem jednu stavku materijala.';
      if (items.length > 200) return 'Najviše 200 stavki po narudžbi.';
      const it = [];
      for (const x of items) {
        const naziv = String(x && x.naziv || '').trim().slice(0, 120), jm = String(x && x.jm || ''), kol = Math.round(parseFloat(String(x && x.kol).replace(',', '.')) * 1000) / 1000;
        if (!naziv) return 'Svaka stavka mora imati naziv materijala.';
        if (!NM_JM.includes(jm)) return 'Odaberite jediničnu mjeru za „' + naziv + '”.';
        if (!isFinite(kol) || kol <= 0 || kol > 1e7) return 'Upišite ispravnu količinu za „' + naziv + '”.';
        it.push({ naziv, jm, kol });
      }
      const now = Date.now(); let o;
      if (b.id) { o = db.narudzbe.find(x => x.id === b.id && x.uid === u.id); if (!o) return 'Narudžba nije pronađena.'; if (o.status === 'sent') {
        /* IZMJENA POSLANE narudžbe: dok nije obrađena (odbijenu radnik ispravlja i ponovno šalje: odbijanje se briše, ostaje u povijesti izmjena); primatelj (i nakon prosljeđivanja) ostaje isti, ostaje poslana, bilježi se izmjena */
        if (o.obr) return 'Narudžba je već obrađena i više se ne može mijenjati.'; if (!b.send) return 'Poslana narudžba ne može se vratiti u neposlane.';
        Object.assign(o, { site, items: it, updated: now }); o.izm = (o.izm || []).concat(o.odb ? { ts: now, odb: o.odb } : { ts: now }).slice(-50); o.odb = null; return o; } }
      else { o = { id: Math.random().toString(36).slice(2) + now.toString(36), uid: u.id, ts: now }; db.narudzbe.push(o); }
      Object.assign(o, { adminId, site, items: it, updated: now, status: b.send ? 'sent' : 'unsent' });
      if (b.send) o.sentTs = now; else o.cancelTs = now;
      return o;
    }
    function nmDelete(u, id) { const i = db.narudzbe.findIndex(x => x.id === id && x.uid === u.id); if (i < 0) return 'Narudžba nije pronađena.'; if (db.narudzbe[i].status === 'sent') return 'Poslana narudžba se ne može obrisati.'; return db.narudzbe.splice(i, 1)[0]; }
    /* obrada narudžbe: primatelj (ili puni administrator) označi Obrađeno / vrati u Neobrađeno, ili je proslijedi drugom primatelju (tada je opet neobrađena) */
    const nmMoze = (u, o) => o && o.status === 'sent' && (o.adminId === u.id || u.role === 'admin');
    function nmObradi(u, id, val) {
      const o = db.narudzbe.find(x => x.id === id); if (!o || o.status !== 'sent') return 'Narudžba nije pronađena.';
      if (!nmMoze(u, o)) return 'Narudžbu može obraditi samo njezin primatelj.';
      o.obr = val ? { ts: Date.now(), by: u.id } : null; if (val) o.odb = null; return o;
    }
    /* ODBIJANJE i BRISANJE (primatelj ili puni administrator): odbijena narudžba ostaje vidljiva svima s razlogom (o.odb), nije u neobrađenima;
       brisanje uklanja poslanu narudžbu potpuno, za radnika, sve administratore i one kojima je proslijeđena */
    function nmOdbij(u, id, val, note) {
      const o = db.narudzbe.find(x => x.id === id); if (!o || o.status !== 'sent') return 'Narudžba nije pronađena.';
      if (!nmMoze(u, o)) return 'Narudžbu može odbiti samo njezin primatelj.';
      o.odb = val ? { ts: Date.now(), by: u.id, note: String(note || '').trim().slice(0, 300) } : null; if (val) o.obr = null; return o;
    }
    function nmObrisi(u, id) {
      const i = db.narudzbe.findIndex(x => x.id === id); if (i < 0 || db.narudzbe[i].status !== 'sent') return 'Narudžba nije pronađena.';
      if (!nmMoze(u, db.narudzbe[i])) return 'Narudžbu može obrisati samo njezin primatelj.';
      return db.narudzbe.splice(i, 1)[0];
    }
    function nmProslijedi(u, id, to) {
      const o = db.narudzbe.find(x => x.id === id); if (!o || o.status !== 'sent') return 'Narudžba nije pronađena.';
      if (!nmMoze(u, o)) return 'Narudžbu može proslijediti samo njezin primatelj.';
      if (!nmPrimatelji().some(x => x.id === to)) return 'Odaberite administratora kojem prosljeđujete narudžbu.';
      if (to === o.adminId) return 'Narudžba je već kod tog administratora.';
      if (!Array.isArray(o.fwd)) o.fwd = [];
      o.fwd.push({ from: o.adminId, to, by: u.id, ts: Date.now() }); o.adminId = to; o.obr = null; o.odb = null; return o;
    }
    const nmNeobr = u => db.narudzbe.filter(o => o.status === 'sent' && o.adminId === u.id && !o.obr && !o.odb).length;
    const nmView = o => ({ ...o, name: nameOf(o.uid), adminName: nameOf(o.adminId), obr: o.obr ? { ...o.obr, name: nameOf(o.obr.by) } : null, odb: o.odb ? { ...o.odb, name: nameOf(o.odb.by) } : null,
      fwd: (o.fwd || []).map(f => ({ ...f, fromName: nameOf(f.from), toName: nameOf(f.to), byName: nameOf(f.by) })) });
    /* radnik: svoje narudžbe; primatelj (adm): poslane njemu, a puni administrator uz svi=1 sve poslane */
    const nmList = (u, adm, svi) => db.narudzbe.filter(o => adm ? o.status === 'sent' && (o.adminId === u.id || (svi && u.role === 'admin')) : o.uid === u.id).sort((a, b) => (b.sentTs || b.updated) - (a.sentTs || a.updated)).slice(0, 2000).map(nmView);
    /* SERVIS – RADNI NALOZI: administrator (ili tko ima pravo 'sv') zadaje nalog jednom ili više radnika; radnik izrađuje zapisnik o izvršenom servisu.
       Statusi: open (zadano) → done (zapisnik poslan, čeka pregled) → closed (pregledano); done se može vratiti na doradu (opet open); open se može otkazati (cancelled).
       Nalozi se ne brišu, pa se broj naloga (RN-godina-redni broj) nikad ne ponavlja. */
    const svRadnici = () => db.users.filter(u => u.role === 'user' && !u.nau && !u.deleted && !u.disabled && !u.purged).map(u => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name, 'hr'));
    const svT = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, n);
    const svMailOk = s => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s);
    const svIso = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
    function svBroj(now) { const y = new Date(now).getFullYear(), p = 'RN-' + y + '-'; let n = 0; db.servisi.forEach(o => { if (String(o.broj || '').startsWith(p)) n = Math.max(n, parseInt(o.broj.slice(p.length), 10) || 0); });
      /* db.svZadnji pamti zadnji broj po godini, pa se broj obrisanog naloga ne dodjeljuje ponovno */ n = Math.max(n, +db.svZadnji[y] || 0); db.svZadnji[y] = n + 1; return p + String(n + 1).padStart(3, '0'); }
    function svSave(u, b) {
      const klijent = svT(b.klijent, 150), adresa = svT(b.adresa, 200), kontakt = svT(b.kontakt, 150), email = svT(b.email, 150), opis = svT(b.opis, 4000), rok = String(b.rok || '');
      const ok = svRadnici().map(x => x.id), uids = [...new Set(Array.isArray(b.uids) ? b.uids.map(String) : [])];
      if (!klijent) return 'Upišite naručitelja (klijenta).';
      if (!adresa) return 'Upišite adresu ili lokaciju servisa.';
      if (!opis) return 'Upišite opis kvara ili zadatka.';
      if (rok && !svIso(rok)) return 'Neispravan rok izvršenja.';
      if (email && !svMailOk(email)) return 'Neispravna e-mail adresa naručitelja.';
      if (!uids.length) return 'Odaberite barem jednog radnika.';
      const now = Date.now(); let o, prije = [];
      if (b.id) {
        o = db.servisi.find(x => x.id === b.id); if (!o) return 'Radni nalog nije pronađen.';
        if (o.status !== 'open') return 'Mijenjati se može samo nalog koji još nije izvršen.';
        prije = o.uids.slice(); if (uids.some(id => !ok.includes(id) && !prije.includes(id))) return 'Odaberite radnike s popisa.';
        Object.assign(o, { klijent, adresa, kontakt, email, opis, rok, hitno: !!b.hitno, uids, updated: now, updatedBy: u.id });
      } else {
        if (uids.some(id => !ok.includes(id))) return 'Odaberite radnike s popisa.';
        o = { id: Math.random().toString(36).slice(2) + now.toString(36), broj: svBroj(now), by: u.id, ts: now, klijent, adresa, kontakt, email, opis, rok, hitno: !!b.hitno, uids, status: 'open', updated: now, zap: null, pregled: null, cancel: null, dorada: [] };
        db.servisi.push(o);
      }
      return { o, novi: uids.filter(id => !prije.includes(id)) };
    }
    const svFind = id => db.servisi.find(x => x.id === id);
    function svZapisnik(u, b, exists) {
      const o = svFind(String(b.id || '')); if (!o || !o.uids.includes(u.id)) return 'Radni nalog nije pronađen.';
      if (o.status !== 'open') return o.status === 'cancelled' ? 'Ovaj radni nalog je otkazan.' : 'Zapisnik za ovaj nalog je već poslan.';
      const datum = String(b.datum || ''), sati = Math.round(parseFloat(String(b.sati).replace(',', '.')) * 100) / 100, radovi = svT(b.radovi, 4000), stanje = b.stanje === 'dalje' ? 'dalje' : 'ok';
      if (!svIso(datum)) return 'Odaberite datum izvršenja.';
      if (datum > todayIso()) return 'Datum izvršenja ne može biti u budućnosti.';
      if (!isFinite(sati) || sati <= 0 || sati > 500) return 'Upišite utrošene sate (broj veći od nule).';
      if (!radovi) return 'Opišite izvedene radove.';
      const files = [...new Set(Array.isArray(b.files) ? b.files.map(String) : [])];
      if (files.length > 10) return 'Najviše 10 fotografija po zapisniku.';
      if (files.some(f => !otpOwn(u.id, f) || (exists && !exists(f)))) return 'Fotografija nije pronađena. Dodajte je ponovno.';
      const items = [];
      for (const x of (Array.isArray(b.items) ? b.items : []).slice(0, 200)) {
        const naziv = svT(x && x.naziv, 120), jm = String(x && x.jm || ''), kol = Math.round(parseFloat(String(x && x.kol).replace(',', '.')) * 1000) / 1000;
        if (!naziv) return 'Svaka stavka materijala mora imati naziv.';
        if (!NM_JM.includes(jm)) return 'Odaberite jediničnu mjeru za „' + naziv + '”.';
        if (!isFinite(kol) || kol <= 0 || kol > 1e7) return 'Upišite ispravnu količinu za „' + naziv + '”.';
        items.push({ naziv, jm, kol });
      }
      const potpis = String(b.potpis || ''), potvrdio = svT(b.potvrdio, 100), emailN = svT(b.emailN, 150);
      if (potpis && (!otpName(potpis) || (exists && !exists(potpis)) || !(otpOwn(u.id, potpis) || (o.zap && o.zap.potpis === potpis)))) return 'Potpis nije pronađen. Neka se naručitelj ponovno potpiše.';
      if (potpis && !potvrdio) return 'Upišite ime i prezime osobe koja se potpisala.';
      if (emailN && !svMailOk(emailN)) return 'Neispravna e-mail adresa naručitelja.';
      o.zap = { ts: Date.now(), by: u.id, datum, sati, radovi, materijal: svT(b.materijal, 2000), napomena: svT(b.napomena, 2000), stanje, potvrdio, files, potpis, emailN, items };
      o.status = 'done'; o.updated = o.zap.ts; o.pregled = null; return o;
    }
    function svPregled(u, id, val) {
      const o = svFind(id); if (!o || (o.status !== 'done' && o.status !== 'closed')) return 'Radni nalog nije pronađen ili još nema zapisnik.';
      o.status = val ? 'closed' : 'done'; o.pregled = val ? { ts: Date.now(), by: u.id } : null; o.updated = Date.now(); return o;
    }
    function svDorada(u, id, note) {
      const o = svFind(id); if (!o || o.status !== 'done') return 'Na doradu se može vratiti samo izvršen, a nepregledan nalog.';
      note = svT(note, 500); if (!note) return 'Upišite što radnik treba ispraviti ili dopuniti.';
      if (!Array.isArray(o.dorada)) o.dorada = []; o.dorada.push({ ts: Date.now(), by: u.id, note, zapBy: o.zap ? o.zap.by : '' });
      o.status = 'open'; o.updated = Date.now(); return o;
    }
    function svOtkazi(u, id, note) {
      const o = svFind(id); if (!o || o.status !== 'open') return 'Otkazati se može samo nalog koji još nije izvršen.';
      o.status = 'cancelled'; o.cancel = { ts: Date.now(), by: u.id, note: svT(note, 300) }; o.updated = Date.now(); return o;
    }
    /* brisanje: samo otkazani nalog; vraća datoteke (fotografije, potpis) koje treba obrisati s diska */
    function svObrisi(u, id) {
      const i = db.servisi.findIndex(x => x.id === id); if (i < 0) return 'Nalog nije pronađen.';
      const o = db.servisi[i]; if (o.status !== 'cancelled') return 'Obrisati se može samo otkazani nalog.';
      { const m = /^RN-(\d{4})-(\d+)$/.exec(String(o.broj || '')); if (m) db.svZadnji[m[1]] = Math.max(+db.svZadnji[m[1]] || 0, +m[2]); } /* broj obrisanog naloga ne smije se ponovno dodijeliti */
      db.servisi.splice(i, 1); const used = new Set(svFiles());
      return { o, files: (o.zap ? (o.zap.files || []).concat(o.zap.potpis ? [o.zap.potpis] : []) : []).filter(f => !used.has(f)) };
    }
    /* "Sakrij": administrator miče pregledani ili otkazani nalog iz SVOG popisa (o.hid = popis id-eva administratora); nalog se ne briše i može se vratiti */
    function svSakrij(u, id, val) {
      const o = svFind(id); if (!o) return 'Nalog nije pronađen.';
      if (val && o.status !== 'closed' && o.status !== 'cancelled') return 'Sakriti se može samo pregledani ili otkazani nalog.';
      const h = new Set(Array.isArray(o.hid) ? o.hid : []); if (val) h.add(u.id); else h.delete(u.id); o.hid = [...h]; return o;
    }
    const svView = (o, u) => ({ ...o, hid: undefined, skriven: !!(u && Array.isArray(o.hid) && o.hid.includes(u.id)), byName: nameOf(o.by), uidNames: o.uids.map(nameOf), zap: o.zap ? { ...o.zap, byName: nameOf(o.zap.by) } : null,
      pregled: o.pregled ? { ...o.pregled, name: nameOf(o.pregled.by) } : null, cancel: o.cancel ? { ...o.cancel, name: nameOf(o.cancel.by) } : null,
      dorada: (o.dorada || []).map(d => ({ ...d, name: nameOf(d.by) })) });
    /* administrator: svi nalozi; radnik: nalozi zadani njemu */
    const svList = (u, adm) => db.servisi.filter(o => adm || o.uids.includes(u.id)).sort((a, b) => b.ts - a.ts).slice(0, 3000).map(o => svView(o, u));
    const svCekaPregled = () => db.servisi.filter(o => o.status === 'done').length;
    const svOtvoreni = uid => db.servisi.filter(o => o.status === 'open' && o.uids.includes(uid)).length;
    const svFiles = () => db.servisi.flatMap(o => o.zap ? (o.zap.files || []).concat(o.zap.potpis ? [o.zap.potpis] : []) : []);
    /* ALAT – ZADUŽIVANJE ALATA: alat je u Skladištu alata (uid null) ili ga duži radnik (uid) na gradilištu (site).
       Zahtjev "Zaduži alat" ide izdavatelju alata kad je alat u skladištu, a inače radniku koji alat trenutno duži.
       Izdavatelji (db.alatIzd, Postavke → Alat; ako nitko nije odabran, svi administratori) izdaju alat iz skladišta, primaju ga natrag
       i uređuju popis alata. Predaja ("Vrati alat" / "Izdaj alat") čeka potvrdu primatelja (o.pred), a potvrđena ulazi u put alata (o.put). */
    const AL_SKL = 'Skladište alata';
    const alRid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
    const alIzdKand = () => db.users.filter(u => !u.deleted && !u.disabled && !u.purged && canG(u, 'al')).map(u => ({ id: u.id, name: u.name, role: u.role })).sort((a, b) => a.name.localeCompare(b.name, 'hr'));
    const alIzdIds = () => { const k = alIzdKand(), L = (Array.isArray(db.alatIzd) ? db.alatIzd : []).filter(id => k.some(x => x.id === id)); return L.length ? L : k.filter(x => x.role === 'admin').map(x => x.id); };
    const alIzd = u => !!u && alIzdIds().includes(u.id);
    const alFind = id => db.alati.find(x => x.id === id);
    const alWho = x => x === 'skl' ? AL_SKL : nameOf(x);
    /* tko odgovara na zahtjev: radnik koji alat duži, a za alat u skladištu izdavatelji */
    const alPrimatelji = o => o.uid ? [o.uid] : alIzdIds();
    const alSmije = (u, o) => o.uid ? o.uid === u.id : alIzd(u);
    function alSave(u, b, exists) {
      if (!alIzd(u)) return 'Popis alata uređuje samo izdavatelj alata (Postavke → Alat).';
      const naziv = svT(b.naziv, 120), nabava = String(b.nabava || ''), opis = svT(b.opis, 1000), foto = String(b.foto || ''), o0 = b.id ? alFind(String(b.id)) : null;
      if (b.id && !o0) return 'Alat nije pronađen.';
      if (!naziv) return 'Upišite naziv alata.';
      if (foto && (!otpName(foto) || (exists && !exists(foto)) || (!(o0 && o0.foto === foto) && !otpOwn(u.id, foto)))) return 'Fotografija nije pronađena. Dodajte je ponovno.';
      const grupa = String(b.grupa || '');
      if (db.alatGrupe.length && !grupa) return 'Odaberite grupu alata.';
      if (grupa && !db.alatGrupe.some(g => g.id === grupa)) return 'Odaberite grupu alata s popisa.';
      if (!o0 && !nabava) return 'Odaberite datum nabave alata.';
      if (nabava && !alIso(nabava)) return svIso(nabava) ? 'Datum nabave ne može biti u budućnosti.' : 'Neispravan datum nabave.';
      const now = Date.now();
      if (o0) { Object.assign(o0, { naziv, grupa, nabava: nabava || o0.nabava || '', opis, foto, updated: now, updatedBy: u.id }); return o0; }
      alInv(db); db.alatZadnji = (+db.alatZadnji || 0) + 1;
      const o = { id: alRid(), inv: alInvBr(db.alatZadnji), naziv, grupa, nabava, oznaka: '', opis, foto, ts: now, by: u.id, uid: null, site: '', since: now, pred: null,
        put: [{ id: alRid(), ts: now, datum: todayIso(), from: '', to: 'skl', site: AL_SKL, nap: 'Alat unesen u popis', by: u.id, potvBy: u.id, pnap: '' }] };
      db.alati.push(o); return o;
    }
    /* GRUPE ALATA: upisuje izdavatelj alata; radnik prvo bira grupu pa vidi alate iz nje */
    const alGrupe = () => db.alatGrupe.slice().sort((a, b) => a.naziv.localeCompare(b.naziv, 'hr', { numeric: true })).map(g => ({ id: g.id, naziv: g.naziv, n: db.alati.filter(o => o.grupa === g.id).length }));
    function alGrupaSave(u, b) {
      if (!alIzd(u)) return 'Grupe alata uređuje izdavatelj alata.';
      const naziv = svT(b.naziv, 80), id = String(b.id || ''), g0 = id ? db.alatGrupe.find(g => g.id === id) : null;
      if (id && !g0) return 'Grupa nije pronađena.'; if (!naziv) return 'Upišite naziv grupe alata.';
      if (db.alatGrupe.some(g => g !== g0 && g.naziv.toLocaleLowerCase('hr') === naziv.toLocaleLowerCase('hr'))) return 'Grupa „' + naziv + '” već postoji.';
      if (g0) { g0.naziv = naziv; return g0; } const g = { id: alRid(), naziv, ts: Date.now(), by: u.id }; db.alatGrupe.push(g); return g;
    }
    function alGrupaDelete(u, id) {
      if (!alIzd(u)) return 'Grupe alata uređuje izdavatelj alata.';
      const i = db.alatGrupe.findIndex(g => g.id === id); if (i < 0) return 'Grupa nije pronađena.';
      const n = db.alati.filter(o => o.grupa === id).length; if (n) return 'Grupa ima alata (' + n + '). Prvo ih premjestite u drugu grupu (Uredi alat).';
      db.alatGrupe.splice(i, 1); return { ok: 1 };
    }
    function alDelete(u, id) {
      if (!alIzd(u)) return 'Alat briše samo izdavatelj alata.';
      const i = db.alati.findIndex(x => x.id === id); if (i < 0) return 'Alat nije pronađen.';
      const [o] = db.alati.splice(i, 1), now = Date.now();
      db.alatZah.forEach(z => { if (z.alatId === id && z.status === 'open') { z.status = 'cancelled'; z.odg = { ts: now, by: u.id, nap: 'Alat je obrisan iz popisa.' }; } });
      return o;
    }
    const alIso = d => svIso(d) && d <= todayIso();
    function alZahtjev(u, id, b) {
      const o = alFind(id); if (!o) return 'Alat nije pronađen.';
      if (o.uid === u.id) return 'Ovaj alat već dužite.';
      if (o.pred && o.pred.to === u.id) return 'Ovaj alat vam je već predan. Potvrdite primitak.';
      if (db.alatZah.some(z => z.alatId === id && z.uid === u.id && z.status === 'open')) return 'Zahtjev za ovaj alat već ste poslali.';
      const site = svT(b.site, 100), nap = svT(b.nap, 300);
      if (site && !(db.sites || []).includes(site)) return 'Odaberite gradilište s popisa.';
      const z = { id: alRid(), alatId: id, uid: u.id, site, nap, ts: Date.now(), status: 'open', to: o.uid || 'skl', odg: null };
      db.alatZah.push(z); return { z, o, to: alPrimatelji(o) };
    }
    const alZFind = id => db.alatZah.find(z => z.id === id);
    function alZOdustani(u, zid) {
      const z = alZFind(zid); if (!z || z.uid !== u.id || z.status !== 'open') return 'Zahtjev nije pronađen ili je već riješen.';
      z.status = 'cancelled'; z.odg = { ts: Date.now(), by: u.id, nap: '' }; return z;
    }
    function alZOdbij(u, zid, nap) {
      const z = alZFind(zid), o = z && alFind(z.alatId); if (!z || !o || z.status !== 'open') return 'Zahtjev nije pronađen ili je već riješen.';
      if (!alSmije(u, o)) return 'Na ovaj zahtjev odgovara ' + (o.uid ? nameOf(o.uid) + ' (trenutno duži alat).' : 'izdavatelj alata.');
      z.status = 'rejected'; z.odg = { ts: Date.now(), by: u.id, nap: svT(nap, 300) };
      notify(z.uid, 'Zahtjev za alat „' + o.naziv + '” je odbio/la ' + nameOf(u.id) + (z.odg.nap ? ' (' + z.odg.nap + ')' : '') + '.', '');
      return { z, o };
    }
    /* predaja: radnik koji duži alat daje ga drugom radniku ili vraća u skladište; izdavatelj izdaje alat iz skladišta */
    function alPredaj(u, id, b) {
      const o = alFind(id); if (!o) return 'Alat nije pronađen.';
      if (o.pred) return 'Predaja ovog alata već čeka potvrdu primatelja (' + alWho(o.pred.to) + ').';
      if (o.uid ? o.uid !== u.id : !alIzd(u)) return o.uid ? 'Alat može predati samo ' + nameOf(o.uid) + ' (trenutno ga duži).' : 'Alat iz skladišta izdaje izdavatelj alata.';
      const to = String(b.to || ''), datum = String(b.datum || ''), nap = svT(b.nap, 300); let site = svT(b.site, 100);
      if (to === 'skl') { if (!o.uid) return 'Alat je već u skladištu.'; site = AL_SKL; }
      else {
        if (!svRadnici().some(x => x.id === to)) return 'Odaberite kome predajete alat.';
        if (to === o.uid) return 'Odaberite drugog radnika.';
        if (!site) return 'Odaberite gradilište.';
        if (!(db.sites || []).includes(site)) return 'Odaberite gradilište s popisa.';
      }
      if (!alIso(datum)) return svIso(datum) ? 'Datum predaje ne može biti u budućnosti.' : 'Odaberite datum predaje.';
      const zid = String(b.zid || ''), z = zid ? alZFind(zid) : null;
      o.pred = { id: alRid(), from: o.uid || 'skl', to, site, datum, nap, ts: Date.now(), by: u.id, zid: z && z.alatId === id ? zid : '' };
      return { o, to: to === 'skl' ? alIzdIds() : [to] };
    }
    function alPOdustani(u, id) {
      const o = alFind(id); if (!o || !o.pred) return 'Predaja nije pronađena ili je već potvrđena.';
      if (o.pred.from === 'skl' ? !alIzd(u) : o.pred.from !== u.id) return 'Predaju može poništiti samo onaj tko predaje alat.';
      const p = o.pred; o.pred = null; return { o, p };
    }
    const alPrimaSmije = (u, p) => p.to === 'skl' ? alIzd(u) : p.to === u.id;
    function alPrimi(u, id, nap) {
      const o = alFind(id); if (!o || !o.pred) return 'Predaja nije pronađena ili je već potvrđena.';
      const p = o.pred; if (!alPrimaSmije(u, p)) return 'Primitak potvrđuje ' + (p.to === 'skl' ? 'izdavatelj alata.' : nameOf(p.to) + '.');
      const now = Date.now(), e = { id: p.id, ts: now, datum: p.datum, from: p.from, to: p.to, site: p.site, nap: p.nap, by: p.by, pts: p.ts, potvBy: u.id, pnap: svT(nap, 300) };
      if (!Array.isArray(o.put)) o.put = []; o.put.push(e);
      o.uid = p.to === 'skl' ? null : p.to; o.site = p.to === 'skl' ? '' : p.site; o.since = now; o.pred = null;
      db.alatZah.forEach(z => { if (z.alatId === id && z.status === 'open' && z.uid === o.uid) { z.status = 'done'; z.odg = { ts: now, by: p.by, nap: '' }; } });
      return { o, p, e };
    }
    function alPOdbij(u, id, nap) {
      const o = alFind(id); if (!o || !o.pred) return 'Predaja nije pronađena ili je već potvrđena.';
      const p = o.pred; if (!alPrimaSmije(u, p)) return 'Primitak potvrđuje ' + (p.to === 'skl' ? 'izdavatelj alata.' : nameOf(p.to) + '.');
      o.pred = null; nap = svT(nap, 300);
      if (p.from !== 'skl') notify(p.from, nameOf(u.id) + ' nije potvrdio/la primitak alata „' + o.naziv + '”' + (nap ? ' (' + nap + ')' : '') + '. Alat i dalje dužite vi.', '');
      return { o, p, nap };
    }
    /* izdavatelj sam upisuje da je alat vraćen u skladište (npr. radnik ga je donio, a nije ga predao u aplikaciji) */
    function alPreuzmi(u, id, b) {
      if (!alIzd(u)) return 'Alat u skladište preuzima izdavatelj alata.';
      const o = alFind(id); if (!o) return 'Alat nije pronađen.'; if (!o.uid) return 'Alat je već u skladištu.';
      const datum = String(b.datum || ''); if (!alIso(datum)) return svIso(datum) ? 'Datum ne može biti u budućnosti.' : 'Odaberite datum.';
      const now = Date.now(), from = o.uid;
      if (!Array.isArray(o.put)) o.put = [];
      o.put.push({ id: alRid(), ts: now, datum, from, to: 'skl', site: AL_SKL, nap: '', by: u.id, pts: now, potvBy: u.id, pnap: svT(b.nap, 300), izd: true });
      o.uid = null; o.site = ''; o.since = now; o.pred = null; return { o, from };
    }
    const alPutV = e => ({ ...e, fromName: e.from ? alWho(e.from) : '', toName: alWho(e.to), byName: nameOf(e.by), potvName: nameOf(e.potvBy) });
    const alView = (o, adm) => ({ id: o.id, inv: o.inv || '', grupa: o.grupa || '', nabava: o.nabava || '', naziv: o.naziv, oznaka: o.oznaka || '', opis: o.opis, foto: o.foto, uid: o.uid, name: o.uid ? nameOf(o.uid) : '', site: o.site, since: o.since,
      lok: o.uid ? o.site : AL_SKL, pred: o.pred ? { ...o.pred, fromName: alWho(o.pred.from), toName: alWho(o.pred.to), byName: nameOf(o.pred.by) } : null,
      put: adm ? (o.put || []).map(alPutV) : undefined });
    const alList = (u, adm) => db.alati.slice().sort((a, b) => a.naziv.localeCompare(b.naziv, 'hr', { numeric: true })).map(o => alView(o, adm));
    /* zahtjevi: radnik vidi svoje i one na koje on odgovara; administrator s pravom 'al' sve otvorene (odgovara samo izdavatelj za skladište) */
    function alZList(u, adm) {
      const t = Date.now() - 30 * 864e5;
      return db.alatZah.filter(z => { const o = alFind(z.alatId); if (adm) return z.status === 'open' && !!o; if (z.uid === u.id) return z.status === 'open' || (z.odg && z.odg.ts > t); return z.status === 'open' && o && o.uid === u.id; })
        .sort((a, b) => b.ts - a.ts).slice(0, 500).map(z => { const o = alFind(z.alatId) || {}; return { ...z, name: nameOf(z.uid), naziv: o.naziv || '(obrisan alat)', oznaka: o.inv || '', toName: o.uid ? nameOf(o.uid) : AL_SKL, toSkl: !o.uid, moj: !!o.id && z.status === 'open' && alSmije(u, o), odg: z.odg ? { ...z.odg, name: nameOf(z.odg.by) } : null }; });
    }
    /* značke: radniku zahtjevi za alat koji duži i predaje koje čekaju njegovu potvrdu; izdavatelju isto za skladište */
    const alZnW = uid => db.alatZah.filter(z => { const o = z.status === 'open' && alFind(z.alatId); return o && o.uid === uid; }).length + db.alati.filter(o => o.pred && o.pred.to === uid).length;
    const alZnA = u => alIzd(u) ? db.alatZah.filter(z => { const o = z.status === 'open' && alFind(z.alatId); return o && !o.uid; }).length + db.alati.filter(o => o.pred && o.pred.to === 'skl').length : 0;
    const alFiles = () => db.alati.map(o => o.foto).filter(Boolean);
    const alFoto = f => !!f && db.alati.some(o => o.foto === f);
    function otpSetSite(u, id, f, site) {
      const o = db.otpremnice.find(x => x.id === id); if (!o || !o.files.includes(f)) return 'Fotografija nije pronađena.';
      site = String(site || '').trim().slice(0, 100); if (!site) return 'Odaberite ili upišite gradilište.';
      if (!(db.sites || []).includes(site) && !db.otpSites.includes(site)) db.otpSites.push(site);
      o.adminSite = o.adminSite || {}; if (site === o.site) delete o.adminSite[f]; else o.adminSite[f] = site; return o;
    }
    function otpAsk(u, id, f, text) {
      const o = db.otpremnice.find(x => x.id === id); if (!o || !o.files.includes(f)) return 'Fotografija nije pronađena.';
      text = String(text || '').trim().slice(0, 500); if (!text) return 'Upišite pitanje.';
      (o.pitanja = o.pitanja || []).push({ id: Math.random().toString(36).slice(2) + Date.now().toString(36), f, ts: Date.now(), from: u.id, text, answer: '', answerTs: 0 });
      notify(o.uid, 'Administrator traži dodatno objašnjenje za otpremnicu (' + (otpSite(o, f) || 'odluka administratora') + ', ' + dfmt(o.date) + ', fotografija ' + (o.files.indexOf(f) + 1) + '): „' + text + '“. Odgovorite u dijelu OTPREMNICE.');
      return o;
    }
    function otpAnswer(u, id, pid, text) {
      const o = db.otpremnice.find(x => x.id === id && x.uid === u.id), q = o && (o.pitanja || []).find(x => x.id === pid); if (!q) return 'Pitanje nije pronađeno.';
      text = String(text || '').trim().slice(0, 1000); if (!text) return 'Upišite odgovor.';
      q.answer = text; q.answerTs = Date.now(); return o;
    }
    /* brisanje: administrator uvijek, radnik svoju otpremnicu samo na dan slanja; vraća datoteke za brisanje */
    function otpDelete(u, id, adm = u.role === 'admin') {
      const i = db.otpremnice.findIndex(o => o.id === id); if (i < 0) return 'Otpremnica nije pronađena.';
      const o = db.otpremnice[i]; if (!adm && (o.uid !== u.id || ymdOf(o.ts) !== todayIso())) return 'Otpremnicu možete obrisati samo na dan slanja. Javite se administratoru.';
      db.otpremnice.splice(i, 1); return o.files;
    }
    /* Ručno brisanje iz pošte: skriva se samo radniku; nepročitana poruka/obavijest time se smatra pročitanom */
    function inboxHide(uid, k, id) {
      const it = inbox(uid).items.find(x => x.k === k && x.id === id); if (!it) return false;
      if (k === 'po') { const p = db.poruke.find(x => x.id === id); if (p && !p.reads[uid]) p.reads[uid] = Date.now(); }
      if (k === 'ob') { const o = db.obav.find(x => x.id === id); if (o) o.read = true; }
      const l = db.inboxDel[uid] = db.inboxDel[uid] || []; l.push(k + '|' + id); if (l.length > 1000) l.splice(0, l.length - 1000);
      return true;
    }
    const fmtNum = n => String(r2(n)).replace('.', ',');
    /* Ako radnik za završen (ili prošli) mjesec nema ispunjen fond sati, manjak se prenosi iz prekovremenih sati u redovan rad.
       m.trans['uid|mjesec'] = broj prenesenih sati; prekovremeni sati unosa smanjuju se razmjerno. */
    const OT = () => {
      const m = otMap(db.entries), cur = todayIso().slice(0, 7), g = {};
      db.entries.forEach(e => { const k = e.uid + '|' + e.date.slice(0, 7), x = g[k] = g[k] || { h: 0, ot: 0, ids: [] }; x.h += e.hours; const o = m.get(e.id) || 0; x.ot += o; if (o) x.ids.push(e.id); });
      m.trans = {};
      Object.entries(g).forEach(([k, x]) => { const mo = k.split('|')[1];
        if (!x.ot || !(db.closed.includes(k) || mo < cur)) return;
        const pren = Math.min(x.ot, Math.max(0, fondU(k.split('|')[0], mo).sati - (x.h - x.ot)));
        if (pren <= 0) return;
        m.trans[k] = r2(pren);
        /* preostali prekovremeni dijele se razmjerno, ali u cijelim satima (pola sata samo ako ga ima u unosima) metodom najvećeg ostatka, da zbroj ostane točan */
        const ost = r2(x.ot - pren), all = x.ids.map(id => m.get(id)), u = all.concat([ost]).every(Number.isInteger) ? 1 : 0.5, n = Math.round(ost / u);
        const raw = all.map(o => o * ost / x.ot / u), fl = raw.map(Math.floor); let left = n - fl.reduce((a, b) => a + b, 0);
        raw.map((v, i) => [v - fl[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (left > 0) { fl[i]++; left--; } });
        x.ids.forEach((id, i) => m.set(id, r2(fl[i] * u))); });
      return m;
    };
    const otv = (m, e) => m.get(e.id) || 0;
    const ents = (month, f) => db.entries.filter(e => e.date.startsWith(month) && (!f.uid || e.uid === f.uid) && (!f.site || e.site === f.site) && (!f.vrsta || vr(e) === f.vrsta));

    function check(u, b, exceptId) {
      const d = String(b.date || ''), h = parseFloat(b.hours), vrsta = String(b.vrsta || 'Redovan rad'), site = String(b.site || '').trim(), meal = NERAD.includes(vrsta) ? '' : String(b.meal || '');
      if (!vrsteOf(u).includes(vrsta)) return 'Odaberite vrstu upisa.';
      if (PRAZNIK_VRSTE.includes(vrsta) && !(holidays(+d.slice(0, 4)).has(d))) return 'Praznik i Rad na praznik mogu se upisati samo na dan državnog praznika u RH.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || (!NERAD.includes(vrsta) && !(Number.isInteger(h) && h > 0 && h <= 24))) return 'Unesite datum i sate (cijeli broj od 1 do 24).';
      if (!site && !NERAD.includes(vrsta)) return 'Odaberite gradilište.';
      if (buDates(u.id).has(d)) return 'Administrator je ' + dfmt(d) + ' označio kao dan bez unosa. Za taj dan se ništa ne upisuje.';
      /* gradilište mora biti s administratorova popisa (stari ručni unosi ostaju valjani pri izmjeni) */
      if (site && !NERAD.includes(vrsta) && !(db.sites || []).includes(site) && !(exceptId && db.entries.some(e => e.id === exceptId && e.site === site))) return 'Gradilište nije na popisu. Pošaljite administratoru zahtjev za novo gradilište.';
      if (!NERAD.includes(vrsta) && d > todayIso()) return 'Radne sate nije moguće upisati za budući datum. Zadnji otključani datum je današnji.';
      const old = exceptId && db.entries.find(e => e.id === exceptId);
      if (vrsta === 'Godišnji odmor' && !goDates(u.id).has(d) && !(old && vr(old) === 'Godišnji odmor' && old.date === d)) return 'Godišnji odmor možete odabrati samo za dane koje je administrator odobrio.';
      if (meal && !db.meals.includes(meal) && !(old && old.meal === meal)) return 'Nepoznata opcija toplog obroka.';
      if (db.closed.includes(u.id + '|' + d.slice(0, 7))) return 'Taj je mjesec završen.';
      if (!NERAD.includes(vrsta) && !meal && !db.entries.some(e => e.uid === u.id && e.date === d && e.meal && e.id !== exceptId)) return 'Odaberite topli obrok.';
      if (meal && db.entries.some(e => e.uid === u.id && e.date === d && e.meal && e.id !== exceptId)) return 'Topli obrok za taj datum već je upisan.';
      const mine = db.entries.filter(e => e.uid === u.id), others = mine.filter(e => e.id !== exceptId), nr = rec(b);
      for (const m of new Set([d.slice(0, 7)].concat(old ? [old.date.slice(0, 7)] : []))) {
        const before = stanje(u.id, m, mine), after = r2(before + bank(others.concat([nr]), m, 0) - bank(mine, m, 0));
        if (after < 0 && after < before) { if (vrsta === 'Slobodan dan' && approval(u.id, d, exceptId)) continue; return vrsta === 'Slobodan dan' ? 'Za Slobodan dan potrebno je barem 8 sati u polju Sati za slobodan dan (trenutno ' + Math.max(0, before) + ' h).' : 'Promjena nije moguća jer je slobodan dan već iskorišten, pa bi Sati za slobodan dan postali negativni.'; };
      }
      return null;
    }
    /* Topli obrok se upisuje uz prvi unos dana. Kad se unos s obrokom obriše, premjesti na drugi dan ili promijeni u neradnu vrstu,
       obrok prelazi na najraniji preostali radni unos tog dana, da dan ne ostane bez toplog obroka. */
    /* dani u mjesecu s radnim unosima, a bez toplog obroka */
    const noMealDays = (uid, month) => { const d = {}; db.entries.forEach(e => { if (e.uid === uid && e.date.startsWith(month) && !NERAD.includes(vr(e))) d[e.date] = d[e.date] || !!e.meal; }); return Object.keys(d).filter(k => !d[k]).sort(); };
    function mealFix(uid, date, meal) {
      if (!meal) return;
      const l = db.entries.filter(e => e.uid === uid && e.date === date && !NERAD.includes(vr(e)));
      if (!l.length || l.some(e => e.meal)) return;
      l.sort((a, b) => (a.ts || 0) - (b.ts || 0))[0].meal = meal;
    }
    /* Gradilište koje radnik upiše ručno (nije s administratorova popisa) sprema se velikim slovima. */
    const upSite = s => (db.sites || []).includes(s) ? s : s.toLocaleUpperCase('hr-HR');
    const rec = b => { const v = String(b.vrsta || 'Redovan rad'), n = NERAD.includes(v); return { date: b.date, site: n ? '' : upSite(String(b.site || '').trim()), vrsta: v, hours: NULA_SATI.includes(v) ? 0 : n ? FIKSNI_SATI : parseFloat(b.hours), meal: n ? '' : String(b.meal || ''), teren: n || VRSTE_NAU.includes(v) ? 0 : (b.teren ? 1 : 0) }; };

    function summary(month, f) {
      const E = ents(month, f), fd = fond(month), wd = fd.dani, dn = fd.dnevno, applies = !f.site && !f.vrsta, norma = fd.sati, rows = {};
      const om = OT(), mk = id => rows[id] = rows[id] || { uid: id, name: nameOf(id), h: 0, ot: 0, t: 0, days: new Set(), m: {}, v: {} };
      if (applies) db.users.filter(u => u.role === 'user' && !u.deleted && (!f.uid || u.id === f.uid)).forEach(u => mk(u.id));
      E.forEach(e => { const r = mk(e.uid), hh = hrs(e); r.h += hh; r.ot += otv(om, e); r.t += e.teren; r.days.add(e.date); r.v[vr(e)] = (r.v[vr(e)] || 0) + hh; if (e.meal) r.m[e.meal] = (r.m[e.meal] || 0) + 1; });
      const cols = [...db.meals]; E.forEach(e => { if (e.meal && !cols.includes(e.meal)) cols.push(e.meal); });
      const list = Object.values(rows).map(r => {
        const v = Object.fromEntries(Object.entries(r.v).map(([k, x]) => [k, r2(x)]));
        /* kao u šihterici: REDOVNI RAD = svi sati + prijenos iz prošlog − prijenos u sljedeći mjesec; PREKOVREMENI = redovni rad − fond (ako je barem 1 h) */
        const u = db.users.find(x => x.id === r.uid) || {}, pin = u.nau ? 0 : pr(r.uid, month), pout = u.nau ? 0 : prOut(r.uid, month).v, red = r2(r.h + pin - pout), nr = fondU(r.uid, month).sati, fs = u.nau ? red : nr; /* naučnik: nema sati za slobodan dan ni prekovremenih, sve je redovni rad */
        return { uid: r.uid, name: r.name, h: r2(r.h), redovni: applies ? red : null, ot: u.nau ? 0 : applies ? (red - fs < 1 ? 0 : r2(red - fs)) : r2(r.ot), otDan: u.nau ? 0 : r2(r.ot), pren: applies ? om.trans[r.uid + '|' + month] || 0 : 0, t: r.t, m: r.m, v, days: r.days.size, closed: db.closed.includes(r.uid + '|' + month),
          prijenos: u.nau ? 0 : pr(r.uid, month), prRucno: hasK(db.prijenos, r.uid + '|' + month), bank: u.nau ? 0 : stanje(r.uid, month), out: u.nau ? 0 : prOut(r.uid, month).v, outRucno: prOut(r.uid, month).rucno, norma: applies ? nr : null, fondBu: applies ? fondU(r.uid, month).bu : 0, razlika: applies ? r2(r2(r.h) - nr) : null };
      }).sort((a, b) => a.name.localeCompare(b.name, 'hr'));
      return { cols, vrste: VRSTE, list, norma: { dani: wd, dnevna: dn, sati: norma, applies } };
    }
    function daily(month, f) {
      const m = {}, om = OT();
      ents(month, f).forEach(e => { const k = e.date + '|' + e.uid, r = m[k] = m[k] || { date: e.date, uid: e.uid, name: nameOf(e.uid), h: 0, ot: 0, sites: [], vrste: [] };
        r.h += e.hours; r.ot += otv(om, e); if (e.site && !r.sites.includes(e.site)) r.sites.push(e.site); if (!r.vrste.includes(vr(e))) r.vrste.push(vr(e)); });
      return Object.values(m).map(r => ({ ...r, h: r2(r.h), ot: r2(r.ot) })).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, 'hr'));
    }
    function sitesRep(month, f) {
      const m = {}, om = OT();
      ents(month, f).filter(e => e.site).forEach(e => { const r = m[e.site] = m[e.site] || { site: e.site, h: 0, ot: 0, w: {}, wo: {} }; r.h += e.hours; r.ot += otv(om, e); r.w[e.uid] = (r.w[e.uid] || 0) + e.hours; r.wo[e.uid] = (r.wo[e.uid] || 0) + otv(om, e); });
      return Object.values(m).map(r => ({ site: r.site, h: r2(r.h), ot: r2(r.ot), radnika: Object.keys(r.w).length,
        radnici: Object.entries(r.w).map(([id, h]) => ({ name: nameOf(id), h: r2(h), ot: r2(r.wo[id]) })).sort((a, b) => b.h - a.h) })).sort((a, b) => b.h - a.h);
    }
    function rowsList(month, f) {
      const om = OT();
      return ents(month, f).map(e => ({ ...e, vrsta: vr(e), name: nameOf(e.uid), ot: otv(om, e) })).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, 'hr') || a.ts - b.ts);
    }
    function slobodni(month, f) {
      return ents(month, f).filter(e => vr(e) === 'Slobodan dan').map(e => ({ id: e.id, uid: e.uid, name: nameOf(e.uid), date: e.date, odobren: db.slreq.some(q => q.entryId === e.id) }))
        .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, 'hr'));
    }
    function missing(month, f, today) {
      if (f.site || f.vrsta) return [];
      const days = weekdays(month).filter(d => d < today), out = [];
      db.users.filter(u => u.role === 'user' && !u.deleted && !u.disabled && (!f.uid || u.id === f.uid) && !db.closed.includes(u.id + '|' + month)).forEach(u => {
        const have = new Set(db.entries.filter(e => e.uid === u.id && e.date.startsWith(month)).map(e => e.date).concat([...buDates(u.id)])), miss = days.filter(d => !have.has(d));
        if (miss.length) out.push({ uid: u.id, name: u.name, dates: miss });
      });
      return out.sort((a, b) => b.dates.length - a.dates.length || a.name.localeCompare(b.name, 'hr'));
    }
    function report(month, f, today) {
      return { ...summary(month, f), daily: daily(month, f), sites: sitesRep(month, f), rows: rowsList(month, f), slobodni: slobodni(month, f), missing: missing(month, f, today) };
    }
    /* Sati po gradilištu: radnici x mjeseci (period = 'YYYY' ili 'all'), uz ukupno po radniku i po mjesecu */
    function siteHours(period, site) {
      const E = db.entries.filter(e => e.site && (period === 'all' || e.date.startsWith(period)) && (!site || e.site === site));
      const months = period === 'all' ? [...new Set(E.map(e => e.date.slice(0, 7)))].sort() : Array.from({ length: 12 }, (_, i) => period + '-' + pad(i + 1));
      const by = {}; E.forEach(e => { const s = by[e.site] = by[e.site] || {}; const w = s[e.uid] = s[e.uid] || {}; const m = e.date.slice(0, 7); w[m] = (w[m] || 0) + e.hours; });
      const sites = Object.keys(by).sort((a, b) => a.localeCompare(b, 'hr')).map(s => {
        const rows = Object.entries(by[s]).map(([uid, w]) => ({ uid, name: nameOf(uid), byMonth: Object.fromEntries(months.map(m => [m, r2(w[m] || 0)])), total: r2(months.reduce((a, m) => a + (w[m] || 0), 0)) }))
          .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'hr'));
        return { site: s, rows, totals: { byMonth: Object.fromEntries(months.map(m => [m, r2(S(rows, x => x.byMonth[m]))])), total: r2(S(rows, x => x.total)) } };
      });
      return { period, months, sites };
    }
    const mLabel = m => m.slice(5) + '.' + m.slice(0, 4) + '.';
    function siteTables(period, site) {
      const d = siteHours(period, site);
      return d.sites.map(s => ({ name: s.site, head: ['Radnik', ...d.months.map(mLabel), 'Ukupno'],
        rows: s.rows.map(x => [x.name, ...d.months.map(m => x.byMonth[m]), x.total]), total: ['Ukupno', ...d.months.map(m => s.totals.byMonth[m]), s.totals.total] }));
    }
    function siteCsv(period, site) {
      const d = siteHours(period, site), head = ['Gradilište', 'Radnik', ...d.months.map(mLabel), 'Ukupno'], rows = [head];
      d.sites.forEach(s => { s.rows.forEach(x => rows.push([s.site, x.name, ...d.months.map(m => x.byMonth[m]), x.total])); rows.push([s.site, 'Ukupno', ...d.months.map(m => s.totals.byMonth[m]), s.totals.total]); });
      return '\uFEFF' + rows.map(r => r.map(v => q(typeof v === 'number' ? String(v).replace('.', ',') : v)).join(';')).join('\r\n');
    }
    function siteXlsx(period, site) {
      const t = siteTables(period, site);
      return xlsxFile(t.length ? t : [{ name: 'Gradilišta', head: ['Nema podataka'], rows: [], total: null }]);
    }
    /* Statistika: rang liste po svim kriterijima za mjesec (YYYY-MM) ili godinu (YYYY) */
    function stats(period, today) {
      const E = db.entries.filter(e => e.date.startsWith(period)), isYear = period.length === 4, users = db.users.filter(u => u.role === 'user' && (!u.deleted || E.some(e => e.uid === u.id))), P = {};
      const om = OT(), mk = id => P[id] = P[id] || { h: 0, ot: 0, rad: 0, prazRad: 0, boln: new Set(), god: new Set(), slob: new Set(), teren: 0, obr: 0, ob: {}, dani: new Set(), dan: {}, site: {} };
      E.forEach(e => { const p = mk(e.uid), v = vr(e); p.h += e.hours; p.ot += otv(om, e); p.dani.add(e.date);
        if (v === 'Redovan rad') p.rad += e.hours; else if (v === 'Rad na praznik') p.prazRad += e.hours;
        else if (v === 'Bolovanje') p.boln.add(e.date); else if (v === 'Godišnji odmor') p.god.add(e.date); else if (v === 'Slobodan dan') p.slob.add(e.date);
        p.teren += e.teren || 0; if (e.meal) { p.obr++; p.ob[e.meal] = (p.ob[e.meal] || 0) + 1; }
        if (!NERAD.includes(v)) { p.dan[e.date] = (p.dan[e.date] || 0) + e.hours; }
        if (e.site) p.site[e.site] = (p.site[e.site] || 0) + e.hours; });
      const t = new Date(today || Date.now()), cy = String(t.getFullYear()), cm = t.getMonth() + 1;
      const months = isYear ? (period > cy ? [] : Array.from({ length: period < cy ? 12 : cm }, (_, i) => period + '-' + pad(i + 1))) : [period];
      const fondSum = months.reduce((a, m) => a + fond(m).sati, 0);
      const ms = isYear ? [] : missing(period, {}, today || todayIso());
      const lists = [], rank = (key, title, unit, items, opts) => {
        const rows = items.filter(x => (opts && opts.all) || x.v > 0).sort((a, b) => b.v - a.v || a.name.localeCompare(b.name, 'hr'));
        let pr = 0; rows.forEach((x, i) => { if (i === 0 || x.v !== rows[i - 1].v) pr = i + 1; x.rank = pr; x.v = r2(x.v); });
        lists.push({ key, title, unit, rows: rows.map(x => ({ rank: x.rank, name: x.name, value: x.v })) });
      };
      const U = (fn, all) => users.filter(u => !all || P[u.id]).map(u => ({ name: u.name, v: P[u.id] ? fn(P[u.id], u) : 0 }));
      rank('h', 'Najviše odrađenih sati (ukupno)', 'h', U(p => p.h));
      rank('ot', 'Najviše prekovremenih sati', 'h', U(p => p.ot));
      rank('rad', 'Najviše sati redovnog rada', 'h', U(p => p.rad));
      rank('razlika', 'Najveći višak sati u odnosu na fond', 'h', users.filter(u => P[u.id]).map(u => ({ name: u.name, v: P[u.id].h - months.reduce((a, m) => a + fondU(u.id, m).sati, 0) })));
      rank('manjak', 'Najveći manjak sati u odnosu na fond', 'h', users.filter(u => P[u.id]).map(u => ({ name: u.name, v: months.reduce((a, m) => a + fondU(u.id, m).sati, 0) - P[u.id].h })).filter(x => x.v > 0));
      rank('dani', 'Najviše dana s upisanim radom', 'dana', U(p => p.dani.size));
      rank('max', 'Najviše sati u jednom danu', 'h', U(p => Math.max(0, ...Object.values(p.dan))));
      rank('d9', 'Najviše dana s 9 i više sati rada', 'dana', U(p => Object.values(p.dan).filter(h => h >= 9).length));
      rank('boln', 'Najviše bolovanja', 'dana', U(p => p.boln.size));
      rank('god', 'Najviše godišnjeg odmora', 'dana', U(p => p.god.size));
      rank('slob', 'Najviše iskorištenih slobodnih dana', 'dana', U(p => p.slob.size));
      rank('praz', 'Najviše sati rada na praznik', 'h', U(p => p.prazRad));
      rank('teren', 'Najviše terenskih dodataka', 'dana', U(p => p.teren));
      rank('obr', 'Najviše toplih obroka (ukupno)', 'obroka', U(p => p.obr));
      const mealNames = [...new Set(db.meals.concat(E.map(e => e.meal).filter(Boolean)))];
      mealNames.forEach(mn => rank('ob:' + mn, 'Topli obrok – ' + mn, 'obroka', U(p => p.ob[mn] || 0)));
      if (!isYear) {
        rank('bank', 'Najviše sati za slobodan dan (stanje)', 'h', users.filter(u => !u.nau).map(u => ({ name: u.name, v: stanje(u.id, period) })).filter(x => x.v !== 0), { all: true });
        rank('miss', 'Najviše radnih dana bez unosa', 'dana', ms.map(x => ({ name: x.name, v: x.dates.length })));
      }
      const pairs = []; users.forEach(u => P[u.id] && Object.entries(P[u.id].site).forEach(([s, h]) => pairs.push({ name: u.name + ' · ' + s, v: h })));
      rank('par', 'Najviše sati radnika na jednom gradilištu', 'h', pairs);
      const st = sitesRep(period, {});
      rank('gs', 'Gradilišta po ukupnim satima', 'h', st.map(s => ({ name: s.site, v: s.h })));
      rank('gso', 'Gradilišta po prekovremenim satima', 'h', st.map(s => ({ name: s.site, v: s.ot })));
      rank('gr', 'Gradilišta po broju radnika', 'radnika', st.map(s => ({ name: s.site, v: s.radnika })));
      return { period, isYear, fond: fondSum, lists };
    }
    const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    function tables(month, f, today) {
      const s = summary(month, f), d = daily(month, f), st = sitesRep(month, f), l = rowsList(month, f), sl = slobodni(month, f), ms = missing(month, f, today), nm = s.norma.applies;
      const sumHead = ['Radnik', 'Dani', 'Sati ukupno', 'Redovni rad', 'Prekovremeni sati', ...VRSTE.map(v => 'Sati – ' + v), 'Fond sati', 'Razlika', 'Prijenos iz prošlog mjeseca', 'Sati za slobodan dan', 'Prijenos u sljedeći mjesec', 'Terenski dodatak', ...s.cols];
      return {
        sum: { name: 'Sažetak', head: sumHead,
          rows: s.list.map(r => [r.name, r.days, r.h, r.redovni === null ? '' : r.redovni, r.ot, ...VRSTE.map(v => r.v[v] || 0), nm ? r.norma : '', nm ? r.razlika : '', r.prijenos, r.bank, r.out, r.t, ...s.cols.map(c => r.m[c] || 0)]),
          total: ['Ukupno u mjesecu', '', r2(S(s.list, r => r.h)), nm ? r2(S(s.list, r => r.redovni || 0)) : '', r2(S(s.list, r => r.ot)), ...VRSTE.map(v => r2(S(s.list, r => r.v[v] || 0))), nm ? r2(S(s.list, r => r.norma)) : '', nm ? r2(S(s.list, r => r.razlika)) : '', r2(S(s.list, r => r.prijenos)), r2(S(s.list, r => r.bank)), r2(S(s.list, r => r.out)), S(s.list, r => r.t), ...s.cols.map(c => S(s.list, r => r.m[c] || 0))] },
        day: { name: 'Sati po danima', head: ['Datum', 'Radnik', 'Vrsta', 'Gradilišta', 'Ukupno sati', 'Prekovremeno u danu'],
          rows: d.map(r => [r.date, r.name, r.vrste.join(', '), r.sites.join(', '), r.h, r.ot]), total: ['Ukupno u mjesecu', '', '', '', r2(S(d, r => r.h)), r2(S(d, r => r.ot))] },
        site: { name: 'Po gradilištima', head: ['Gradilište', 'Sati', 'Prekovremeno u danu', 'Radnika', 'Radnici'],
          rows: st.map(r => [r.site, r.h, r.ot, r.radnika, r.radnici.map(w => w.name + ' ' + fmtNum(w.h) + ' h' + (w.ot ? ' (prekovremeno ' + fmtNum(w.ot) + ' h)' : '')).join('; ')]), total: ['Ukupno', r2(S(st, r => r.h)), r2(S(st, r => r.ot)), '', ''] },
        det: { name: 'Svi unosi', head: ['Datum', 'Radnik', 'Vrsta', 'Gradilište', 'Sati', 'Prekovremeno u danu', 'Topli obrok', 'Terenski dodatak'],
          rows: l.map(e => [e.date, e.name, e.vrsta, e.site, e.hours, e.ot, e.meal, e.teren || 0]), total: ['Ukupno u mjesecu', '', '', '', r2(S(l, e => e.hours)), r2(S(l, e => e.ot)), '', S(l, e => e.teren || 0)] },
        sl: { name: 'Slobodni dani', head: ['Datum', 'Radnik', 'Uz odobren zahtjev'], rows: sl.map(e => [e.date, e.name, e.odobren ? 'Da' : 'Ne']), total: ['Ukupno u mjesecu', sl.length, ''] },
        mis: { name: 'Bez unosa', head: ['Radnik', 'Broj dana', 'Datumi'], rows: ms.map(r => [r.name, r.dates.length, r.dates.join(', ')]), total: null }
      };
    }
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    function csv(month, kind, f, today) {
      const t = tables(month, f, today)[kind] || tables(month, f, today).sum;
      const rows = [t.head, ...t.rows].concat(t.total ? [t.total] : []);
      return '﻿' + rows.map(r => r.map(v => q(typeof v === 'number' ? String(v).replace('.', ',') : v)).join(';')).join('\r\n');
    }
    /* ŠIHTERICA (oblik tvrtkinog predloška): podaci za list svakog radnika u mjesecu (aktivni radnici i svi koji imaju unose) */
    const MJESECI = ['SIJEČANJ', 'VELJAČA', 'OŽUJAK', 'TRAVANJ', 'SVIBANJ', 'LIPANJ', 'SRPANJ', 'KOLOVOZ', 'RUJAN', 'LISTOPAD', 'STUDENI', 'PROSINAC'];
    /* topli obrok: označavaju se samo dani s obrokom Vlastiti trošak */
    function sihterice(month, uid) {
      const E = db.entries.filter(e => e.date.startsWith(month) && (!uid || e.uid === uid)), y = +month.slice(0, 4), m = +month.slice(5, 7), fd = fond(month);
      const ids = new Set(E.map(e => e.uid)); db.users.filter(u => u.role === 'user' && !u.deleted && !u.disabled && (!uid || u.id === uid)).forEach(u => ids.add(u.id));
      const add = (o, d, h) => { o[d] = r2((o[d] || 0) + h); };
      return [...ids].map(id => {
        const u = db.users.find(x => x.id === id) || {}, s = { name: nameOf(id), mjesec: MJESECI[m - 1] + ' ' + y + '.', dana: new Date(Date.UTC(y, m, 0)).getUTCDate(), sites: [], sd: {}, pr: {}, go: {}, bo: {}, obrok: {}, teren: {}, prijenos: u.nau ? 0 : pr(id, month), prijenosOut: u.nau ? 0 : prOut(id, month).v, fond: u.nau ? null : fondU(id, month).sati };
        const st = {};
        E.filter(e => e.uid === id).sort((a, b) => a.date < b.date ? -1 : 1).forEach(e => {
          const d = +e.date.slice(8, 10), v = vr(e);
          if (v === 'Slobodan dan') add(s.sd, d, 0);
          else if (v === 'Praznik') add(s.pr, d, e.hours);
          else if (v === 'Godišnji odmor') add(s.go, d, e.hours);
          else if (v === 'Bolovanje' || v === 'Bolest') add(s.bo, d, e.hours);
          else if (!NERAD.includes(v)) add(st[e.site || '–'] = st[e.site || '–'] || {}, d, e.hours);
          if (e.meal && e.meal.toLocaleLowerCase('hr') === 'vlastiti trošak') s.obrok[d] = 1;
          if (e.teren) s.teren[d] = 1;
        });
        const sl = Object.entries(st).map(([name, dd]) => ({ name, d: dd }));
        /* svako gradilište u svom retku; više od 10 gradilišta nastavlja se na sljedećem listu/stranici (sihterica.js, sihPdf) */
        s.sites = sl;
        return s;
      }).sort((a, b) => a.name.localeCompare(b.name, 'hr'));
    }
    function xlsx(month, f, today) {
      const t = tables(month, f, today), list = [t.sum, t.day, t.site, t.det];
      if (t.sl.rows.length) list.push(t.sl);
      if (t.mis.rows.length) list.push(t.mis);
      return xlsxFile(list);
    }
    return { manOut, zhDo, mealFix, noMealDays, sihterice, prMap, prOutMap, stanje, prChain, VRSTE, NERAD, VRSTE_NAU, vrsteOf, nameOf, nmNazivi, nmObradi, nmOdbij, nmObrisi, nmProslijedi, nmNeobr, check, rec, summary, daily, sitesRep, rowsList, slobodni, stats, missingDays, buDates, fondU, buGrupa, buDelete, rangeDates, goDates, goStats, notify, inbox, inboxHide, inboxClean, otpKey, otpName, otpOwn, otpCheck, otpList, otpDelete, OTP_ADMIN, nmPrimatelji, nmSave, svRadnici, svSave, svZapisnik, svPregled, svDorada, svOtkazi, svSakrij, svObrisi, svView, svList, svCekaPregled, svOtvoreni, svFiles, AL_SKL, alGrupe, alGrupaSave, alGrupaDelete, alIzdKand, alIzdIds, alIzd, alSave, alDelete, alZahtjev, alZOdustani, alZOdbij, alPredaj, alPOdustani, alPrimi, alPOdbij, alPreuzmi, alList, alZList, alZnW, alZnA, alFiles, alFoto, alPrimatelji, nmList, nmDelete, nmView, canG, OTP_DANA, otpExpire, otpSite, otpSitesAll, otpSetSite, otpAsk, otpAnswer, dfmt, siteHours, siteCsv, siteXlsx, missing, report, tables, csv, xlsx, workdays, holidays, fond, weekdays, bank, pr, approval };
  }
  /* ===== DNEVNIK PROMJENA: trajni zapis promjena koje rade administratori, voditelji radova i radnici s administratorskim pravima
     (tko, kada, što, staro → novo). Zapisi u db.dnevnik [{id,ts,uid,name,t,o,d}], čuvaju se 2 godine. Lozinke i glasovi se ne bilježe. ===== */
  const DN_GOD = 2 * 365 * 864e5;
  const DN_SKIP = new Set(['POST login', 'POST logout', 'POST password', 'POST push', 'POST seen', 'POST obav/read', 'POST sitenews/seen', 'POST push/test', 'POST otpremnice/seen', 'POST glas', 'DELETE inbox', 'POST smtp/test', 'POST poruke/read', 'POST poruke/prilog', 'POST alati/foto', 'POST otpremnice/foto', 'POST report']);
  /* [naziv, a] – a = administratorska radnja i kad je radi radnik s pravom */
  const DN_T = {
    'PUT config': ['Postavke: gradilišta i topli obrok', 1], 'PUT smtp': ['Postavke: e-pošta', 1], 'PUT tvrtka': ['Postavke: podaci tvrtke', 1], 'PUT alati-izd': ['Postavke: izdavatelji alata', 1],
    'POST users': ['Novi korisnik', 1], 'PUT users': ['Izmjena korisnika', 1], 'DELETE users': ['Brisanje korisnika', 1], 'POST users/purge': ['Trajno brisanje korisnika', 1], 'POST users/sendlogin': ['Slanje podataka za prijavu', 1],
    'PUT prijenos': ['Prijenos sati', 1], 'PUT godisnji': ['Godišnji odmor: broj dana', 1], 'POST reopen': ['Ponovno otvoren mjesec', 1], 'POST close': ['Završen mjesec', 0],
    'POST requests/decide': ['Odluka: otvaranje mjeseca', 1], 'POST requests/change': ['Promjena odluke: otvaranje mjeseca', 1],
    'POST slreq/decide': ['Odluka: slobodan dan', 1], 'POST slreq/change': ['Promjena odluke: slobodan dan', 1],
    'POST gorq/decide': ['Odluka: godišnji odmor', 1], 'POST gorq/change': ['Promjena odluke: godišnji odmor', 1], 'POST gorq/grupa': ['Godišnji odmor za više radnika', 1],
    'POST sitereq/decide': ['Odluka: novo gradilište', 1], 'DELETE zahtjev': ['Brisanje odbijenog zahtjeva', 1],
    'POST bezunosa': ['Dani bez unosa', 1], 'DELETE bezunosa': ['Brisanje dana bez unosa', 1],
    'POST poruke': ['Obavijest radnicima', 1], 'DELETE poruke': ['Brisanje obavijesti radnicima', 1],
    'POST narudzbe/obradi': ['Narudžba materijala obrađena', 1], 'POST narudzbe/obrisi': ['Brisanje narudžbe materijala', 1], 'POST narudzbe/odbij': ['Narudžba materijala odbijena', 1], 'POST narudzbe/proslijedi': ['Narudžba materijala proslijeđena', 1], 'DELETE narudzbe': ['Brisanje narudžbe materijala', 0],
    'POST otpremnice': ['Nova otpremnica', 0], 'POST otpremnice/pitanje': ['Pitanje o otpremnici', 1], 'PUT otpremnice/site': ['Gradilište otpremnice', 1], 'DELETE otpremnice': ['Brisanje otpremnice', 0],
    'POST servisi': ['Radni nalog (servis)', 1], 'POST servisi/dorada': ['Radni nalog vraćen na doradu', 1], 'POST servisi/otkazi': ['Radni nalog otkazan', 1], 'POST servisi/pregled': ['Radni nalog pregledan', 1], 'POST servisi/sakrij': ['Radni nalog sakriven', 1], 'DELETE servisi': ['Brisanje radnog naloga', 1],
    'POST alati': ['Alat: unos ili izmjena', 1], 'DELETE alati': ['Brisanje alata', 1], 'POST alati-grupe': ['Grupa alata', 1], 'DELETE alati-grupe': ['Brisanje grupe alata', 1], 'POST alati/preuzmi': ['Alat preuzet u skladište', 1],
    'PUT glas/admin': ['Najbolji djelatnik: postavke', 1], 'POST glas/admin': ['Najbolji djelatnik', 1],
    'POST entries': ['Novi unos radnog vremena', 0], 'PUT entries': ['Izmjena unosa radnog vremena', 0], 'DELETE entries': ['Brisanje unosa radnog vremena', 0]
  };
  const DN_COL = { users: 'users', alati: 'alati', 'alati-grupe': 'alatGrupe', servisi: 'servisi', narudzbe: 'narudzbe', otpremnice: 'otpremnice', slreq: 'slreq', gorq: 'gorq', requests: 'requests', sitereq: 'sitereq', poruke: 'poruke', bezunosa: 'bezUnosa', entries: 'entries' };
  const DN_ZK = { sl: 'slreq', go: 'gorq', mj: 'requests', gr: 'sitereq' };
  const DN_POLJA = { name: 'ime', username: 'korisničko ime', role: 'uloga', disabled: 'onemogućen', deleted: 'izbrisan', prava: 'prava', email: 'e-mail', nau: 'naučnik', status: 'status', note: 'napomena', site: 'gradilište', date: 'datum', od: 'od', do: 'do', hours: 'sati', vrsta: 'vrsta', meal: 'topli obrok', naziv: 'naziv', grupa: 'grupa', obr: 'obrađeno', odb: 'odbijeno', text: 'tekst', until: 'vrijedi do', adel: 'obrisano kod administratora', hid: 'sakriveno', ukupno: 'ukupno', pocetno: 'početno' };
  const DN_PRAVA = { ot: 'Otpremnice', ev: 'Evidencija', al: 'Alat', nm: 'Narudžbe materijala', sv: 'Servis', iz: 'Izvještaji', sl: 'Slobodni dani', go: 'Godišnji odmor', gr: 'Gradilišta', st: 'Statistika', ob: 'Topli obrok', po: 'Obavijesti radnicima', zh: 'Odobreni zahtjevi', ak: 'Aktivnosti radnika' };
  const DN_ULOGA = { user: 'Korisnik', vod: 'Voditelj radova', admin: 'Administrator', nau: 'Naučnik' };
  const DN_TAJNO = /pass|lozink|hash|salt|pin|secret|token|sig|potpis|foto|files|img|data|keys|endpoint/i;
  const DN_SUM = /^(ts|updated|created|seen|otpSeen|ack|read|izm|fwd|hist|log|decided|changed|by)$|Ts$|By$|At$/;
  const DN_STATUS = { open: 'na čekanju', approved: 'prihvaćeno', rejected: 'odbijeno', sent: 'poslano', draft: 'u pripremi', done: 'gotovo', cancelled: 'otkazano' };
  function dnevnik(db) {
    const nameOf = id => (db.users.find(u => u.id === id) || {}).name || id || '?';
    const kratko = v => { const s = v === undefined || v === null || v === '' ? '–' : v === true ? 'da' : v === false ? 'ne' : Array.isArray(v) ? (v.every(x => typeof x !== 'object') ? v.join(', ') || '–' : v.length + ' stavki') : typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 120 ? s.slice(0, 117) + '…' : s; };
    const kopija = o => o ? JSON.parse(JSON.stringify(o)) : null;
    const DN_AKC = ['decide', 'change', 'obradi', 'obrisi', 'odbij', 'proslijedi', 'pitanje', 'site', 'dorada', 'otkazi', 'pregled', 'sakrij', 'preuzmi', 'purge', 'sendlogin', 'grupa', 'admin', 'read', 'seen', 'foto', 'prilog', 'test', 'zapisnik', 'odgovor', 'zahtjev', 'odustani', 'predaj', 'primi'];
    function kljuc(m, s) { const a = s.slice(1).find(x => DN_AKC.includes(x)); return m + ' ' + s[0] + (a ? '/' + a : ''); }
    function meta(m, s) { /* cilj: [zbirka, objekt] */
      if (s[0] === 'zahtjev') { const k = DN_ZK[s[1]]; return k ? [k, (db[k] || []).find(x => x.id === s[2])] : [null, null]; }
      const k = DN_COL[s[0]]; if (!k || !s[1]) return [k, null];
      const id = s[1] === 'zahtjev' ? s[2] : s[1]; return [k, (db[k] || []).find(x => x.id === id) || null];
    }
    function opis(k, o) { if (!o) return ''; if (k === 'users') return o.name || o.username || '';
      const p = []; if (o.uid) p.push(nameOf(o.uid)); const n = o.naziv || o.name || o.title; if (n) p.push(n); if (o.inv) p.push(o.inv); if (o.broj) p.push('br. ' + o.broj);
      if (o.site) p.push(o.site); if (o.od && o.do) p.push(o.od + ' – ' + o.do); else if (o.date) p.push(o.date); if (o.month) p.push(o.month); if (o.text) p.push('„' + kratko(o.text).slice(0, 60) + '”'); return p.join(', '); }
    function razlika(a, b) { const out = []; if (!a || !b) return out; new Set(Object.keys(a).concat(Object.keys(b))).forEach(f => {
      if (DN_TAJNO.test(f) || DN_SUM.test(f)) return; const x = JSON.stringify(a[f]), y = JSON.stringify(b[f]); if (x === y) return;
      if (typeof a[f] === 'number' && a[f] > 1e12 || typeof b[f] === 'number' && b[f] > 1e12) return;
      const lj = v => f === 'status' ? DN_STATUS[v] || v : f === 'prava' && Array.isArray(v) ? v.map(g => DN_PRAVA[g] || g) : f === 'role' ? DN_ULOGA[v] || v : v;
      out.push((DN_POLJA[f] || f) + ': ' + kratko(lj(a[f])) + ' → ' + kratko(lj(b[f]))); }); return out; }
    function tijelo(b) { return Object.keys(b || {}).filter(f => !DN_TAJNO.test(f) && b[f] !== '' && b[f] != null && typeof b[f] !== 'object').map(f => (DN_POLJA[f] || f) + ': ' + kratko(b[f])); }
    function pre(m, u, s, b) { try { const [k, o] = meta(m, s), r = { o: kopija(o), k };
      if (s[0] === 'config') r.cfg = { sites: (db.sites || []).slice(), meals: (db.meals || []).slice() };
      if (s[0] === 'tvrtka') r.x = kopija(db.tvrtka || {});
      if (s[0] === 'smtp') r.x = { ...(db.smtp || {}), appUrl: db.appUrl || '' };
      if (s[0] === 'alati-izd') r.x = (db.alatIzd || []).slice();
      if (s[0] === 'glas') r.x = kopija(db.glas || {});
      if (s[0] === 'prijenos') { const kk = b.uid + '|' + b.month; r.x = (b.kind === 'out' ? db.prijenosOut || {} : db.prijenos || {})[kk]; }
      if (s[0] === 'godisnji') r.x = kopija((db.godisnji || {})[b.uid + '|' + parseInt(b.year)]);
      return r; } catch (e) { return {}; } }
    /* vraća zapis {t,o,d} ili null */
    function rec(m, u, s, b, P, grp) { b = b || {}; P = P || {}; const key = kljuc(m, s); if (DN_SKIP.has(key)) return null;
      const T = DN_T[key] || DN_T[m + ' ' + s[0]], [k, o1] = meta(m, s), o0 = P.o, k0 = P.k || k;
      if (u.role === 'user' && !grp && !(T && T[1]) && !(o0 && o0.uid && o0.uid !== u.id)) return null;
      if (u.role === 'user' && !T) return null;
      let t = T ? T[0] : m + ' ' + s.join('/'), o = opis(k0, o1 || o0), d = [];
      if (s[0] === 'config') { const c = P.cfg || { sites: [], meals: [] }, S = db.sites || [], M = db.meals || [];
        const os = c.sites.filter(x => !S.includes(x)), ds = S.filter(x => !c.sites.includes(x)), om = c.meals.filter(x => !M.includes(x)), dm = M.filter(x => !c.meals.includes(x));
        if (ds.length) d.push('Dodano gradilište: ' + ds.join(', ')); if (os.length) d.push('Obrisano gradilište: ' + os.join(', ')); if (dm.length) d.push('Dodana opcija toplog obroka: ' + dm.join(', ')); if (om.length) d.push('Obrisana opcija toplog obroka: ' + om.join(', '));
        if (!d.length) return null; t = (os.length || ds.length) && (om.length || dm.length) ? 'Postavke: gradilišta i topli obrok' : os.length || ds.length ? 'Postavke: gradilišta' : 'Postavke: topli obrok'; }
      else if (s[0] === 'tvrtka') { d = razlika(P.x || {}, db.tvrtka || {}); if (!d.length) return null; }
      else if (s[0] === 'smtp') { d = razlika(P.x || {}, { ...(db.smtp || {}), appUrl: db.appUrl || '' }); if (b.pass) d.push('lozinka e-pošte promijenjena'); if (b.clearPass) d.push('lozinka e-pošte obrisana'); if (!d.length) return null; }
      else if (s[0] === 'alati-izd') { const a = (P.x || []).map(nameOf), n = (db.alatIzd || []).map(nameOf); d.push(kratko(a) + ' → ' + kratko(n)); }
      else if (s[0] === 'glas' && m === 'PUT') { d = razlika(P.x || {}, db.glas || {}); }
      else if (s[0] === 'glas') { t = 'Najbolji djelatnik: ' + (s[2] || ''); }
      else if (s[0] === 'prijenos') { const kk = b.uid + '|' + b.month, n = (b.kind === 'out' ? db.prijenosOut || {} : db.prijenos || {})[kk];
        o = nameOf(b.uid) + ', ' + b.month; d.push((b.kind === 'out' ? 'prijenos u sljedeći mjesec' : 'prijenos iz prošlog mjeseca') + ': ' + (P.x == null ? 'automatski' : P.x + ' h') + ' → ' + (n == null ? 'automatski' : n + ' h')); }
      else if (s[0] === 'godisnji') { o = nameOf(b.uid) + ', ' + parseInt(b.year) + '.'; d = razlika(P.x || {}, (db.godisnji || {})[b.uid + '|' + parseInt(b.year)] || {}); }
      else if (s[0] === 'reopen' || s[0] === 'close') { o = nameOf(b.uid || u.id) + ', ' + (b.month || ''); }
      else if (m === 'DELETE' || key === 'POST users/purge' || key === 'POST narudzbe/obrisi') { if (!o) o = tijelo(b).join(', '); }
      else if (o0 && o1) { d = razlika(o0, o1); if (b.note && !d.some(x => x.startsWith('napomena:'))) d.push('napomena: ' + kratko(b.note)); if (key.endsWith('/decide') && b.approve !== undefined && !d.length) d.push(b.approve ? 'prihvaćeno' : 'odbijeno'); }
      else if (o1 && !o0) { d.push('novo'); const z = razlika({}, o1).slice(0, 8); d = d.concat(z.map(x => x.replace(': – → ', ': '))); }
      else { d = tijelo(b).slice(0, 10); if (s[0] === 'bezunosa' && Array.isArray(b.uids)) d.unshift('radnici: ' + b.uids.map(nameOf).join(', ')); if (Array.isArray(b.dates)) d.push('dani: ' + b.dates.join(', ')); }
      if (key === 'PUT users' && b.password) d.push('lozinka promijenjena');
      if (key === 'POST users') { const nu = db.users.find(x => x.username === String(b.username || '').trim().toLowerCase()); o = nu ? nu.name : String(b.name || ''); d = ['uloga: ' + (DN_ULOGA[b.role] || DN_ULOGA.user)]; }
      return { t, o: o || '', d: d.join('; ') }; }
    function push(u, z) { if (!z) return; db.dnevnik = db.dnevnik || []; const n = Date.now(), L = db.dnevnik;
      L.push({ id: (L.length ? L[L.length - 1].id : 0) + 1, ts: n, uid: u.id, name: u.name, t: z.t, o: z.o, d: z.d });
      while (L.length && L[0].ts < n - DN_GOD) L.shift(); }
    function ymd(ts) { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    function list(q) { q = q || {}; const tx = String(q.q || '').toLocaleLowerCase('hr-HR');
      return (db.dnevnik || []).filter(z => (!q.od || ymd(z.ts) >= q.od) && (!q.do || ymd(z.ts) <= q.do) && (!q.uid || z.uid === q.uid) && (!tx || (z.t + ' ' + z.o + ' ' + z.d + ' ' + z.name).toLocaleLowerCase('hr-HR').includes(tx))).slice().reverse(); }
    function osobe() { const m = {}; (db.dnevnik || []).forEach(z => { m[z.uid] = z.name; }); return Object.keys(m).map(id => ({ id, name: nameOf(id) === id ? m[id] : nameOf(id) })).sort((a, b) => a.name.localeCompare(b.name, 'hr')); }
    function vrijeme(ts) { const d = new Date(ts), p = x => String(x).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + '. ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
    function xlsx(q) { const L = list(q); return xlsxFile([{ name: 'Dnevnik promjena', head: ['Vrijeme', 'Tko', 'Radnja', 'Na čemu', 'Promjena'], rows: L.map(z => [vrijeme(z.ts), z.name, z.t, z.o, z.d]), total: null }]); }
    return { pre, rec, push, list, osobe, xlsx, vrijeme, kljuc };
  }
  Core.dn = dnevnik; Core.xlsxFile = xlsxFile;
  Core.zip = zip; Core.VRSTE = VRSTE; Core.NERAD = NERAD; Core.VRSTE_NAU = VRSTE_NAU; Core.NULA_SATI = NULA_SATI; Core.PRAZNIK_VRSTE = PRAZNIK_VRSTE; Core.workdays = workdays; Core.fond = fond; Core.bank = bank; Core.weekdays = weekdays; Core.holidays = holidays; Core.pdf = pdfDoc; Core.sihPdf = sihPdf; Core.NM_JM = NM_JM; Core.nmDoc = nmDoc; Core.nmTotal = nmTotal; Core.nmNum = nmNum; Core.svDoc = svDoc; Core.TVRTKA = TVRTKA; Core.SV_ST = SV_ST; Core.SV_STANJE = SV_STANJE; Core.AL_SKL = 'Skladište alata'; Core.alInv = alInv;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core; else root.Core = Core;
})(typeof window !== 'undefined' ? window : this);
