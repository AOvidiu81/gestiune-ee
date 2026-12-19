// cerere-layout.js — forma comuna a cererilor angajatilor (concediu de odihna,
// invoire, incetare prin acordul partilor, demisie), folosita IDENTIC de:
//   - aplicatia soferilor (pv/js/pdf-cereri.js -> PDF facut pe telefon)
//   - GestiuneEE (Angajati -> Cereri -> Cerere noua, prin import() din index.html)
// v106 (cerut de Ovidiu, 14.12): macheta aprobata — antet cu siglele ORIGINALE
// aliniate la distante egale (cerc = inaltimea logo-ului, codurile pe linia
// „ACOPERIRE NATIONALA”), „Catre, CONDUCEREA ... / Sediul social”, caseta
// „Nr. inregistrare / Data (se completeaza la sediu)”, „Domnule Director,”,
// perioada concediului in tabel („1 ZI” / „N ZILE”), semnatura solicitantului
// imediat sub text, REZERVAT CONDUCERII (AVIZAT = responsabilul depozitului +
// adresa depozitului, APROBAT = managerul zonal) cu data ca CAMP DE FORMULAR in
// PDF (elementele cu data-pdf-field — vezi pdf-generate.js / crrPdf din index.html).
// Fara importuri si cu stilul in pagina, ca sa mearga la fel in ambele aplicatii.
// Caile imaginilor sunt relative la folderul pv/ (GestiuneEE pune <base href="pv/">).

// APROBAT: managerul zonal (functia din fisa ei din aplicatie: soferi / profiles = MANAGER ZONAL)
export const CERERE_APROBAT = { functie: 'Manager Zonal', nume: 'ANITOIU ANA-MARIA' };
const SEDIU = 'Str. M. Eminescu nr. 9, Vlahita, jud. Harghita';

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const up = (s) => String(s || '').trim().toUpperCase();
export const zileText = (n) => (Number(n) === 1 ? '1 ZI LUCRATOARE' : `${n} ZILE LUCRATOARE`);

const SIGLE = [['iso_9001_ring.png', 'iso_9001_cod.png'], ['iso_14001_ring.png', 'iso_14001_cod.png'], ['ohsas_18001_ring.png', 'ohsas_18001_cod.png'], ['sa_8000_ring.png', 'sa_8000_cod.png']];

const CSS = `
.doc-page.crr{width:210mm;height:297mm;min-height:297mm;box-sizing:border-box;padding:5mm 16mm 8mm;background:#fff;color:#16233c;font-family:Georgia,'Times New Roman','Noto Serif',serif;display:flex;flex-direction:column;position:relative;font-size:10pt;line-height:1.35}
.crr *{box-sizing:border-box}
.crr .c-top{display:flex;align-items:flex-start;justify-content:space-between}
.crr .c-cell{width:19mm;display:flex;flex-direction:column;align-items:center}
.crr .c-rg{height:10.97mm;width:auto;display:block}.crr .c-cd{height:3.67mm;width:auto;margin-top:.1mm;display:block}.crr .c-cp{height:13.4mm;width:auto;display:block}
.crr .c-logo{width:36mm}.crr .c-logo img{width:100%;display:block}
.crr .c-acop{font-family:Arial,sans-serif;font-weight:600;font-size:6.5pt;color:#1b2550;letter-spacing:1.05pt;margin-top:1mm;text-align:justify;text-align-last:justify;white-space:nowrap}
.crr .c-rule{height:1.4pt;background:#0b3b66;margin-top:2.5mm}
.crr .c-adr{display:flex;justify-content:space-between;align-items:flex-start;margin-top:7mm;font-family:Arial,sans-serif;font-size:9.6pt}
.crr .c-adr b{display:block;font-size:10.5pt;margin-top:.8mm}
.crr .c-inreg{width:62mm;border:.8pt solid #b7c0cf;border-radius:1.5mm;padding:2.5mm 4mm;font-size:9pt}
.crr .c-rw{display:flex;align-items:flex-end;gap:1.5mm;line-height:1.3;margin-bottom:2.2mm}.crr .c-rw span{flex:1;border-bottom:.5pt solid #97a4b8;height:4mm}
.crr .c-inote{font-size:7pt;color:#5b6b84;line-height:1.2;text-align:center;margin-top:.5mm}
.crr h1.c-t{font-family:Arial,sans-serif;text-align:center;color:#0b3b66;font-size:16pt;letter-spacing:1.2pt;margin:13mm 0 0;font-weight:700;line-height:1.2}
.crr .c-dom{margin-top:11mm;font-size:12pt}
.crr .c-body{margin-top:5mm;font-size:12pt;line-height:1.75;text-align:justify;text-indent:12mm}
.crr .c-body+.c-body{margin-top:2mm}
.crr .c-nl{margin-top:5mm;font-size:8.6pt;color:#5b6b84;line-height:1.4;font-family:Arial,sans-serif}
.crr table.c-per{border-collapse:collapse;width:100%;margin-top:7mm;font-family:Arial,sans-serif}
.crr .c-per th{background:#eef2f8;color:#0b3b66;font-size:8.6pt;letter-spacing:.5pt;padding:2.2mm;border:.8pt solid #b7c0cf;font-weight:700}
.crr .c-per td{text-align:center;font-size:13pt;font-weight:700;padding:3.2mm;border:.8pt solid #b7c0cf}
.crr .c-mult{margin-top:7mm;font-size:12pt;text-indent:12mm}
.crr .c-sign{display:flex;justify-content:space-between;align-items:flex-end;margin-top:10mm;font-family:Arial,sans-serif}
.crr .c-lab{font-size:8pt;color:#5b6b84;letter-spacing:.5pt;font-weight:700}
.crr .c-val{font-size:11pt;font-weight:700;margin-top:1mm}
.crr .c-sol{text-align:center;width:70mm}
.crr .c-slot{height:17mm;border-bottom:.6pt solid #97a4b8;display:flex;align-items:flex-end;justify-content:center}
.crr .c-slot img{max-height:16mm;max-width:66mm;display:block}
.crr .c-sp{flex:1 1 auto;min-height:6mm}
.crr .c-rez{font-family:Arial,sans-serif;font-size:8pt;font-weight:700;color:#5b6b84;letter-spacing:1pt;display:flex;align-items:center;gap:3mm;margin-bottom:3mm}
.crr .c-rez:before,.crr .c-rez:after{content:"";flex:1;border-top:.6pt dashed #a5aec0}
.crr .c-boxes{display:flex;gap:6mm}
.crr .c-bx{flex:1;border:.8pt solid #b7c0cf;border-radius:1.5mm;padding:3mm 4mm;font-family:Arial,sans-serif;height:40mm;display:flex;flex-direction:column}
.crr .c-bx .t{font-weight:800;color:#0b3b66;font-size:10pt;letter-spacing:.8pt}
.crr .c-bx .n{font-size:9.4pt;margin-top:1mm}.crr .c-bx .nm{font-size:10pt;font-weight:700;margin-top:.6mm}.crr .c-bx .ad{font-size:8.4pt;color:#5b6b84;margin-top:.4mm}
.crr .c-f{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end}
.crr .c-col{width:32mm}.crr .c-col.sg{width:42mm}
.crr .c-ln{height:6mm;border-bottom:.6pt solid #97a4b8}
.crr .c-cap{text-align:center;padding-top:1mm;font-size:8pt;color:#5b6b84}
.crr .c-foot{margin-top:5mm}
.crr .c-fr{height:1.4pt;background:#b3273f;margin-bottom:1.6mm}
.crr .c-frow{display:flex;align-items:center;gap:2.5mm}
.crr .c-frow img{width:20mm;height:9mm;object-fit:contain}
.crr .c-fsep{width:.5pt;height:9mm;background:#99a3b3}
.crr .c-ft{font-family:Arial,sans-serif;font-size:6.4pt;color:#33415c;line-height:1.35;flex:1}
.crr .c-fp{font-family:Arial,sans-serif;font-size:7.2pt;color:#5b6b84;align-self:flex-end;white-space:nowrap}
.crr .c-badge{position:absolute;top:40mm;right:18mm;transform:rotate(-12deg);border:1.2mm solid rgba(179,39,63,.35);color:rgba(179,39,63,.45);font:800 22pt Arial,sans-serif;padding:1mm 5mm;letter-spacing:2pt}
`;

/** Pagina completa a cererii (un singur <section class="doc-page crr">, cu stilul inclus).
 * depot: { nume, adresa, reprezentant, email, telefon } */
export function cererePageHtml({ title, bodyHtml, nume, semnaturaUrl, dataEmitere, depot = {}, isPreview = false }) {
  const dep = up(depot.nume || 'HUNEDOARA');
  const rep = up(depot.reprezentant || 'ANITOIU OVIDIU');
  // v110 (cerut de Ovidiu, 19.12): in subsol numele de familie doar cu initiala (A. OVIDIU), ca pe PV; la AVIZAT ramane intreg
  const repScurt = ((p) => p.length > 1 ? p[0].charAt(0) + '. ' + p.slice(1).join(' ') : rep)(rep.split(/\s+/).filter(Boolean));
  const adresa = String(depot.adresa || '').trim();
  const email = String(depot.email || '').trim() || `${dep.toLowerCase().replace(/[^a-z0-9]+/g, '')}@eurowc.ro`;
  const tel = String(depot.telefon || '').trim() || '0735 214 762';
  const sigle = SIGLE.map(([r, c]) => `<div class="c-cell"><img class="c-rg" src="assets/docs/sigle/${r}" alt=""/><img class="c-cd" src="assets/docs/sigle/${c}" alt=""/></div>`).join('');
  return `
<section class="doc-page crr"><style>${CSS}</style>
  <div class="c-top">${sigle}<div class="c-cell"><img class="c-cp" src="assets/docs/sigle/certp.png" alt=""/></div>
    <div class="c-logo"><img src="assets/docs/logo_ee.png" alt="Euro Ecologic"/><div class="c-acop">ACOPERIRE NATIONALA</div></div></div>
  <div class="c-rule"></div>
  ${isPreview ? '<div class="c-badge">PREVIEW</div>' : ''}
  <div class="c-adr"><div>Catre,<b>CONDUCEREA S.C. EURO ECOLOGIC S.R.L.</b>Sediul social: ${esc(SEDIU)}</div>
    <div class="c-inreg"><div class="c-rw">Nr. inregistrare:<span></span></div><div class="c-rw">Data:<span></span></div><div class="c-inote">(se completeaza la sediu)</div></div></div>
  <h1 class="c-t">${esc(title)}</h1>
  <div class="c-dom">Domnule Director,</div>
  ${bodyHtml}
  <div class="c-sign"><div><div class="c-lab">DATA</div><div class="c-val">${esc(dataEmitere)}</div></div>
    <div class="c-sol"><div class="c-slot">${semnaturaUrl ? `<img src="${esc(semnaturaUrl)}" alt="semnatura"/>` : ''}</div>
      <div class="c-lab" style="margin-top:1.2mm">NUMELE SI SEMNATURA SOLICITANTULUI</div><div class="c-val">${esc(up(nume) || '-')}</div></div></div>
  <div class="c-sp"></div>
  <div class="c-rez">REZERVAT CONDUCERII</div>
  <div class="c-boxes">
    <div class="c-bx"><div class="t">AVIZAT</div><div class="n">Responsabil Depozit ${esc(dep)}</div><div class="nm">${esc(rep)}</div><div class="ad">${esc(adresa) || '&#160;'}</div>
      <div class="c-f"><div class="c-col"><div class="c-ln" data-pdf-field="data_avizat"></div><div class="c-cap">Data</div></div><div class="c-col sg"><div class="c-ln"></div><div class="c-cap">Semnatura</div></div></div></div>
    <div class="c-bx"><div class="t">APROBAT</div><div class="n">${esc(CERERE_APROBAT.functie)}</div><div class="nm">${esc(CERERE_APROBAT.nume)}</div><div class="ad">&#160;</div>
      <div class="c-f"><div class="c-col"><div class="c-ln" data-pdf-field="data_aprobat"></div><div class="c-cap">Data</div></div><div class="c-col sg"><div class="c-ln"></div><div class="c-cap">Semnatura si stampila</div></div></div></div>
  </div>
  <div class="c-foot"><div class="c-fr"></div><div class="c-frow"><img src="assets/logo/euro_ecologic_logo.png" alt=""/><div class="c-fsep"></div><div class="c-ft">
    <div><b>SC EURO ECOLOGIC SRL</b> | Sediu social: ${esc(SEDIU)}.</div>
    <div>0742 029 410 | Nr. Reg. Com.: J 2007000205190 | CUI: RO 21311085 | Website: www.eurowc.ro</div>
    <div>Punct de lucru <b>${esc(dep)}</b>: ${esc(email)} / <b>${esc(tel)}</b> &#160;|&#160; <b>${esc(repScurt)}</b></div></div>
    <div class="c-fsep"></div><div class="c-fp">Pagina 1 din 1</div></div></div>
</section>`;
}

const B = (s) => `<div class="c-body">${s}</div>`;
const cap = (nume, ci) => `Subsemnatul <strong>${esc(up(nume) || '-')}</strong>, identificat cu C.I. seria si nr. <strong>${esc(up(ci) || 'N/A')}</strong>`;
const ment = (m) => (String(m || '').trim() ? B(`<strong>Mentiuni:</strong> ${esc(String(m).trim())}`) : '');

export function concediuBody({ nume, ci, functia, de, pana, zile }) {
  return B(`${cap(nume, ci)}, angajat al societatii S.C. EURO ECOLOGIC S.R.L. in functia de <strong>${esc(up(functia) || 'ANGAJAT')}</strong>, va rog sa imi aprobati efectuarea concediului de odihna in perioada de mai jos:`) +
    `<table class="c-per"><tr><th>INCEPAND CU DATA DE</th><th>PANA LA DATA DE (INCLUSIV)</th><th>NUMAR ZILE</th></tr>` +
    `<tr><td>${esc(de)}</td><td>${esc(pana)}</td><td>${esc(zileText(zile))}</td></tr></table>` +
    `<div class="c-mult">Va multumesc.</div>`;
}

export function invoireBody({ nume, ci, functia, data, oraInceput, oraSfarsit, motiv, recuperare }) {
  return B(`${cap(nume, ci)}, angajat in functia de <strong>${esc(up(functia) || 'ANGAJAT')}</strong>, va rog sa aprobati acordarea unei invoiri in data de <strong>${esc(data)}</strong>, in intervalul orar <strong>${esc(oraInceput)} - ${esc(oraSfarsit)}</strong>, pentru ${esc(String(motiv || '').trim() || 'motive personale')}.`) +
    (recuperare ? B('Mentionez ca timpul aferent invoirii va fi recuperat ulterior, conform programului si procedurilor interne stabilite.') : '') +
    `<div class="c-mult">Va multumesc.</div>` +
    `<div class="c-nl">Nota legala: invoirea este o absenta motivata acordata prin acordul partilor; aplicarea concreta se face conform regulamentului intern/contractului colectiv, iar art. 54 din Codul muncii permite suspendarea raportului de munca prin acordul partilor.</div>`;
}

export function acordBody({ nume, ci, functia, data, mentiuni }) {
  return B(`${cap(nume, ci)}, avand functia de <strong>${esc(up(functia) || 'ANGAJAT')}</strong>, va rog sa aprobati incetarea contractului individual de munca prin acordul partilor, incepand cu data de <strong>${esc(data)}</strong>.`) +
    B('Temei legal: art. 55 lit. b din Codul muncii (incetare prin acordul partilor).') + ment(mentiuni);
}

export function demisieBody({ nume, ci, functia, data, zile, conducere, mentiuni }) {
  return B(`${cap(nume, ci)}, avand functia de <strong>${esc(up(functia) || 'ANGAJAT')}</strong>, va notific demisia cu preaviz de <strong>${esc(zile)} zile lucratoare</strong>, solicitand incetarea contractului individual de munca la data de <strong>${esc(data)}</strong>.`) +
    B('Temei legal: art. 81 din Codul muncii (demisie cu preaviz).') +
    B(`Durata preaviz selectata: <strong>${esc(zile)} zile lucratoare</strong>${conducere ? ' (functie de conducere)' : ''}.`) + ment(mentiuni);
}

/** Pozitiile campurilor de formular (data_avizat / data_aprobat) dintr-o pagina deja asezata in DOM,
 * in puncte PDF (A4 = 595.28 x 841.89, originea JOS-stanga, cum cere PDF-ul). */
export function campuriPdf(pageEl) {
  const pr = pageEl.getBoundingClientRect();
  const k = 595.28 / pr.width;
  return Array.from(pageEl.querySelectorAll('[data-pdf-field]')).map((e) => {
    const r = e.getBoundingClientRect();
    const x1 = (r.left - pr.left) * k, x2 = (r.right - pr.left) * k;
    const yTop = (r.top - pr.top) * k, yBot = (r.bottom - pr.top) * k;
    return { name: e.getAttribute('data-pdf-field'), x1, x2, y1: 841.89 - yBot + 0.8, y2: 841.89 - yTop };
  });
}
