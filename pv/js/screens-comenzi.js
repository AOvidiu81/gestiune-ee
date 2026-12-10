// screens-comenzi.js — "Comenzi active": comenzile generate in GestiuneEE
// (butonul verde), comune pentru toti soferii, grupate pe zile. Apasat pe o
// comanda -> se deschide PV-ul potrivit, precompletat (soferul verifica si
// corecteaza). "PV fara comanda" -> meniul de pana acum.
// Lista vine din functia comenzi_active() din baza si se pastreaza local
// (MetaRepo 'comenziActive'), ca sa se vada si fara semnal.
// O comanda dispare din lista doar cand Ovidiu pune PV = V in GestiuneEE.

import { el, formatDateRo, weekdayLabelRo, pad2 } from './utils.js';
import { pushScreen } from './router.js';
import { MetaRepo } from './db.js';
import { getSupabase } from './auth.js';
import { PROCESS_TYPES } from './catalog-defaults.js';
import { openProcessVerbalForm } from './screens-pv-form.js';

const CACHE_KEY = 'comenziActive';

// Tip comanda (GestiuneEE) -> tip PV
const TIP_PV = {
  AMPLASARE: 'AMPLASARE',
  SUPLIMENTARE: 'AMPLASARE',
  'EVENIMENT-A': 'AMPLASARE',
  RIDICARE: 'RIDICARE',
  REDUCERE: 'RIDICARE',
  'EVENIMENT-R': 'RIDICARE',
  'SPONSORIZARE-A': 'AMPLASARE',   // v94 (cerut de Ovidiu, 30.10): sponsorizarea pe PV de amplasare / ridicare, cu mentiunea SPONSORIZARE
  'SPONSORIZARE-R': 'RIDICARE',
  PRELUARE: 'AMPLASARE',   // v98 (cerut de Ovidiu, 25.11): PV de AMPLASARE [ PRELUARE ] — toaletele altui depozit, preluate de noi in servisare
  SERVISARE: 'SERVISARE',
  VANZARE: 'VANZARE',
};

// Culorile cerute pentru comenzi: amplasare verde, ridicare rosu, servisare portocaliu
const CULOARE_TIP = { AMPLASARE: '#2E8B3C', RIDICARE: '#C0392B', SERVISARE: '#D97706' };

function accentFor(pvType) {
  return CULOARE_TIP[pvType] || (PROCESS_TYPES.find((p) => p.type === pvType) || {}).accent || '#0b3b66';
}

function parseDay(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return y ? new Date(y, m - 1, d) : null;
}

// v96: ora comenzii (GestiuneEE v7.95) — „Ora amplasare / ridicare / servisare”
function oraEticheta(tip) {
  return /RIDICARE|EVENIMENT-R|REDUCERE/.test(tip || '') ? 'Ora ridicare' : /SERVIS/.test(tip || '') ? 'Ora servisare' : 'Ora amplasare';
}
function oraRand(c) {
  return c.ora ? el('div', { class: 'ca-ora' }, ['🕗 ', `${oraEticheta(c.tip_miscare)}: `, el('b', {}, [c.ora])]) : null;
}
function ridicareRand(c) {
  if (c.tip_miscare !== 'EVENIMENT-A' || !(c.ev_rid || c.ev_rid_ora)) return null;
  const z = c.ev_rid ? parseDay(c.ev_rid) : null;
  const t = [z ? `${weekdayLabelRo(z)} ${formatDateRo(z)}` : '', c.ev_rid_ora ? `ora ${c.ev_rid_ora}` : ''].filter(Boolean).join(' · ');
  return el('div', { class: 'ca-linie' }, ['↩ Ridicare: ', el('b', {}, [t])]);
}

function isoOf(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function oraDin(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  const azi = isoOf(new Date()) === isoOf(d);
  return `${azi ? '' : formatDateRo(d) + ' '}${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Comanda -> obiectul pe care formularul de PV il stie deja de la importul
 * din WhatsApp (vezi parseGestiuneOrder in whatsapp-import.js). */
// s32 (v5.13): comanda pe toata anexa — randurile legate (grup_id) se pun pe comanda principala (c.extra).
// Randurile al caror rand principal nu mai e in lista (PV = V pe el) nu se mai arata.
function grupeaza(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  rows.forEach((r) => { r.extra = []; });
  const out = [];
  rows.forEach((r) => {
    if (r.grup_id && r.grup_id !== r.id) { const m = byId.get(r.grup_id); if (m) m.extra.push(r); return; }
    out.push(r);
  });
  return out;
}
// Produsele comenzii pe locatii: o locatie = un PV (varianta B, Primaria); o singura locatie = un PV cu toate produsele
// v90 (18.10): comanda din exterior pe mai multe locatii (miscari.locatii, GestiuneEE v6.26) — fiecare locatie
// devine un „rand” al comenzii (aceeasi comanda, adresa + bucatile locatiei), cu PV-ul ei (pv_records.locatie_cod)
function locatiile(c) {
  if (Array.isArray(c.locatii) && c.locatii.length > 1 && !(c.extra || []).length) {
    return c.locatii.map((L) => [Object.assign({}, c, {
      jud: L.jud || c.jud, loc: L.localitate || '', sat: L.locatie || '', buc: Math.abs(Number(L.buc) || 0),
      pv_facut_de: L.pv_facut_de || null, pv_facut_la: L.pv_facut_la || null,
      locatie_cod: L.cod || '', serii: [], serii_punct: [],
    })]);
  }
  const toate = [c, ...(c.extra || [])];
  const k = (x) => [x.jud, x.loc, x.sat].map((v) => String(v || '').trim().toUpperCase()).join('|');
  const m = new Map();
  toate.forEach((x) => { const key = k(x); if (!m.has(key)) m.set(key, []); m.get(key).push(x); });
  return [...m.values()];
}

// v105 (cerut de Ovidiu, 10.12): la Mentiuni pe PV — „Incepand cu data de 10.12.2026 raman pe locatie 1 toaleta.”
// Cantitatea vine din baza (comenzi_active_cant: anexele locatiei la contractele noastre, comenzile adresei la exterior).
// Comanda pe mai multe locatii → nu se scrie (nu stim pe care). Ridicare → doar cand nu mai ramane nimic.
const CANT_UM = { toalete: ['toaleta', 'toalete'], containere: ['container', 'containere'], garduri: ['gard', 'garduri'] };
function cantLocatieText(c) {
  const n = Number(c.cant_loc), um = CANT_UM[c.camp_loc];
  if (!um || !Number.isFinite(n) || n < 0 || !c.data) return '';
  if (Array.isArray(c.locatii) && c.locatii.length > 1) return '';
  const t = c.tip_miscare || '', z = String(c.data).slice(0, 10).split('-').reverse().join('.');
  const buc = (k) => k === 1 ? '1 ' + um[0] : k + ' ' + um[1];
  if (/^(AMPLASARE|SUPLIMENTARE)$/.test(t)) return n > 0 ? `Incepand cu data de ${z} ${n === 1 ? 'este' : 'sunt'} pe locatie ${buc(n)}.` : '';
  if (t === 'REDUCERE') return n > 0 ? `Incepand cu data de ${z} ${n === 1 ? 'ramane' : 'raman'} pe locatie ${buc(n)}.` : `Incepand cu data de ${z} nu mai raman ${um[1]} pe locatie.`;
  if (t === 'RIDICARE') return n === 0 ? `Incepand cu data de ${z} nu mai raman ${um[1]} pe locatie.` : '';
  return '';
}

function prefillDin(c, items) {
  const address = [c.jud ? `Jud. ${String(c.jud).toUpperCase()}` : '', c.loc, c.sat].filter(Boolean).join(', ');
  // v95 (cerut de Ovidiu, 30.10): „La Contract” = doar numarul contractului (fara data); anexa doar unde se face act
  // (AMPLASARE / SUPLIMENTARE / REDUCERE / EVENIMENT-A) — la ridicare (anexa -R FINAL) nu se face act, deci nu apare
  const cuAnexa = /^(AMPLASARE|SUPLIMENTARE|REDUCERE|EVENIMENT-A)$/.test(c.tip_miscare || '');
  const ctr = c.nr_ctr ? `${c.nr_ctr}${c.anexa && cuAnexa ? '  ·  ' + c.anexa : ''}` : '';
  return {
    clientName: c.client || '',
    address,
    persRes: c.pers_resp || '',
    tel: c.telefon || '',
    ctr,
    servisare: c.frecv_serv || '',
    dep: c.depozit || '',
    productQty: Math.abs(Number(c.buc) || 0),
    productText: [c.produs, c.model].filter(Boolean).join(' '),
    // Seriile trecute in GestiuneEE la amplasare (fara prefixul fix "EE-" al campului)
    cantText: cantLocatieText(c),   // v105
    mentiune: /^SPONSORIZARE-/.test(c.tip_miscare || '') ? 'SPONSORIZARE' : TIP_PV[c.tip_miscare] && TIP_PV[c.tip_miscare] !== c.tip_miscare ? c.tip_miscare + (c.anexa ? ' - ' + c.anexa : '') : '',   // s29; v94: SPONSORIZARE
    aux: String(c.accesorii || '').split(',').map((x) => x.trim()).filter(Boolean),   // s28: accesoriile comenzii -> Elemente auxiliare
    series: (Array.isArray(c.serii) ? c.serii : []).map((s) => String((s && s.serie) || '').trim().replace(/^EE-?\s*/i, '')).filter(Boolean),
    // s30: seriile care sunt acum la client (locatia) — in PV soferul apasa pe cele ridicate
    seriiPunct: (Array.isArray(c.serii_punct) ? c.serii_punct : []).map((s) => ({ serie: String((s && s.serie) || '').trim().replace(/^EE-?\s*/i, ''), model: (s && (s.model || s.produs)) || '' })).filter((s) => s.serie),
    // s32: celelalte produse ale comenzii (aceeasi locatie) -> randuri noi de produs in PV
    extraProducts: (items || []).filter((x) => x.id !== c.id).map((x) => ({
      qty: Math.abs(Number(x.buc) || 0),
      text: [x.produs, x.model].filter(Boolean).join(' '),
      aux: String(x.accesorii || '').split(',').map((y) => y.trim()).filter(Boolean),
    })),
  };
}

async function citesteDinCloud() {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('comenzi_active');
  if (error) throw error;
  const rows = data || [];
  // Seriile vin dintr-o functie separata (comenzi_active_serii); daca cererea
  // pica, lista de comenzi ramane buna, doar fara serii.
  try {
    const rs = await supabase.rpc('comenzi_active_serii');
    if (!rs.error) {
      const dupaId = new Map((rs.data || []).map((x) => [x.id, x]));
      rows.forEach((r) => {
        const x = dupaId.get(r.id);
        if (x) { r.serii = x.serii; r.serii_punct = x.serii_punct; }
      });
    }
  } catch (e) { /* fara serii */ }
  try {
    const rg = await supabase.rpc('comenzi_active_grup');   // s32
    if (!rg.error) {
      const g = new Map((rg.data || []).map((x) => [x.id, x.grup_id]));
      rows.forEach((r) => { if (g.has(r.id)) r.grup_id = g.get(r.id); });
    }
  } catch (e) { /* fara grupare */ }
  try {
    const rz = await supabase.rpc('comenzi_active_serv');   // v84: zilele si traseul puse pe comanda (GestiuneEE v5.91)
    if (!rz.error) {
      const z = new Map((rz.data || []).map((x) => [x.id, x]));
      rows.forEach((r) => { const x = z.get(r.id); if (x) { if (x.zi_serv) r.zi_servisare = x.zi_serv; r.traseu = x.traseu || ''; } });
    }
  } catch (e) { /* fara zile / traseu din comanda */ }
  try {
    const ro = await supabase.rpc('comenzi_active_ora');   // v96 (GestiuneEE v7.95): ora comenzii + ridicarea programata la eveniment
    if (!ro.error) {
      const o = new Map((ro.data || []).map((x) => [x.id, x]));
      rows.forEach((r) => { const x = o.get(r.id); if (x) { r.ora = x.ora || ''; r.ev_rid = x.ev_rid || ''; r.ev_rid_ora = x.ev_rid_ora || ''; } });
    }
  } catch (e) { /* fara ora */ }
  try {
    const rl = await supabase.rpc('comenzi_active_locatii');   // v90: locatiile comenzii din exterior + PV pe fiecare
    if (!rl.error) {
      const l = new Map((rl.data || []).map((x) => [x.id, x.locatii]));
      rows.forEach((r) => { if (l.has(r.id)) r.locatii = l.get(r.id); });
    }
  } catch (e) { /* fara locatii: comanda ramane pe adresa principala */ }
  try {
    const rc = await supabase.rpc('comenzi_active_cant');   // v105 (cerut de Ovidiu, 10.12): cate bucati sunt / raman pe locatie dupa miscare
    if (!rc.error) {
      const q = new Map((rc.data || []).map((x) => [x.id, x]));
      rows.forEach((r) => { const x = q.get(r.id); if (x && x.cant != null) { r.cant_loc = x.cant; r.camp_loc = x.camp || ''; } });
    }
  } catch (e) { /* fara cantitatea de pe locatie */ }
  await MetaRepo.set(CACHE_KEY, { rows, at: new Date().toISOString() });
  return rows;
}

// Accesoriile, prescurtate ca in GestiuneEE (cerut 03.10), ca sa nu lungeasca cardul comenzii
// v85 (cerut de Ovidiu, 14.10): produsul la singular / plural dupa numar (1 TOALETA · 6 TOALETE), ca in GestiuneEE
const PL_CUV = { TOALETA: 'TOALETE', ECOLOGICA: 'ECOLOGICE', CONTAINER: 'CONTAINERE', CABINA: 'CABINE', LAVOAR: 'LAVOARE', CUB: 'CUBURI',
  FOSA: 'FOSE', SEPTICA: 'SEPTICE', GARD: 'GARDURI', PANOU: 'PANOURI', GENERATOR: 'GENERATOARE', REZERVOR: 'REZERVOARE', DUS: 'DUSURI',
  PISOAR: 'PISOARE', CLEMA: 'CLEME', TALPA: 'TALPI', SANITAR: 'SANITARE', SANITARA: 'SANITARE', MOBILA: 'MOBILE', MOBIL: 'MOBILE', BIROU: 'BIROURI' };
function prodN(prod, n) {
  const t = String(prod == null ? '' : prod); if (!t || Math.abs(Number(n)) === 1) return t;
  return t.split(/(\s+)/).map((w) => { const k = w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase(), pl = PL_CUV[k];
    return !pl ? w : (w === w.toLowerCase() ? pl.toLowerCase() : pl); }).join('');
}
// v91 (lista lui Ovidiu, 25.10, ca GestiuneEE v6.96): DS · DP-Z · LI · LE · DH-J · AC · RI · BAC (+ DPH)
const ACC_SCURT = { 'DOZATOR SAPUN': 'DS', 'LAVOAR INTERIOR': 'LI', 'LAVOAR INT.': 'LI', 'LAVOAR EXTERIOR': 'LE',
  'DISPENSER PROSOP TIP Z': 'DP-Z', 'DISPENCER PROSOP TIP Z': 'DP-Z', 'DISPENCER HARTIE IG. JUMBO': 'DH-J', 'DISPENSER HARTIE IG. JUMBO': 'DH-J',
  'AER CONDITIONAT': 'AC', 'RADIATOR INCALZIRE': 'RI', 'BOILER APA CALDA': 'BAC', 'BAILER APA CALDA': 'BAC',
  'DISPENSER PROSOP': 'DPH', 'DISPENSER PROSOP HARTIE': 'DPH', 'DISPENCER PROSOP HARTIE': 'DPH' };
// Seriile unei comenzi, grupate pe model: "ARMAL EE-1, EE-2; MONDO EE-3"
function seriiText(lista) {
  const g = {};
  (Array.isArray(lista) ? lista : []).forEach((s) => {
    const m = s.model || s.produs || '';
    (g[m] = g[m] || []).push(s.serie || 'fara serie');
  });
  return Object.keys(g).map((m) => (m ? m + ' ' : '') + g[m].join(', ')).join('; ');
}
const accScurt = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => ACC_SCURT[x.toUpperCase()] || x).join(', ');

export async function openComenziActive(ctx) {
  return pushScreen(({ pop }) => buildComenziActive({ ...ctx, pop }));
}

/** Construieste ecranul de comenzi active. Folosit si de aplicatia unica
 * pentru soferi (/sofer/) ca fila "Comenzi": embedded = fara bara de sus cu
 * sageata si fara butonul de jos; screen.reload() cere din nou lista. */
// v86 (cerut de Ovidiu, 14.10): „Am preluat” pe comenzile de azi. Se tine si local (pe telefon, ziua de azi),
// ca alerta sa se opreasca si fara semnal; in baza se scrie cu preia_comanda (preluat_de / preluat_la).
const KEY_PRELUATE = 'ee-comenzi-preluate';
function preluateLocal() {
  try { const v = JSON.parse(localStorage.getItem(KEY_PRELUATE) || 'null'); if (v && v.zi === isoOf(new Date())) return new Set(v.ids || []); } catch (e) {}
  return new Set();
}
function preluateAdauga(ids) {
  const s = preluateLocal(); ids.forEach((i) => s.add(i));
  try { localStorage.setItem(KEY_PRELUATE, JSON.stringify({ zi: isoOf(new Date()), ids: [...s] })); } catch (e) {}
}

export function buildComenziActive({ driver, car, depot, onFaraComanda, onStare, pop, embedded = false }) {
  return (() => {
    const screen = el('div', { class: 'screen' });
    const refreshBtn = el('button', { class: 'icon-btn', title: 'Reincarca', onclick: () => load(true) }, ['⟳']);
    if (!embedded) {
      screen.appendChild(
        el('div', { class: 'topbar' }, [
          el('button', { class: 'icon-btn', onclick: () => pop(undefined) }, ['←']),
          el('div', { class: 'topbar-title' }, ['Comenzi active']),
          refreshBtn,
        ])
      );
    }

    let rows = [];
    let perioada = 'azi'; // azi | sapt | toate
    let judet = '';
    let statusText = '';
    let offline = false;
    const deschise = new Set(); // comenzile din alte zile, desfacute de sofer

    const filtre = el('div', { class: 'ca-filtre' });
    const status = el('div', { class: 'ca-status' });
    const lista = el('div', { class: 'ca-lista' });

    function renderFiltre() {
      filtre.innerHTML = '';
      const chips = el('div', { class: 'ca-chips' });
      [
        ['azi', 'Azi'],
        ['sapt', 'Saptamana asta'],
        ['toate', 'Toate'],
      ].forEach(([k, label]) => {
        chips.appendChild(
          el('button', { class: `ca-chip ca-chip-${k}${perioada === k ? ' on' : ''}`, onclick: () => { perioada = k; renderFiltre(); renderLista(); } }, [label])
        );
      });
      filtre.appendChild(chips);
      const judete = [...new Set(rows.map((r) => (r.jud || '').toUpperCase()).filter(Boolean))].sort();
      if (judete.length > 1 || judet) {
        const sel = el('select', { class: 'field-input ca-jud', onchange: (e) => { judet = e.target.value; renderLista(); } }, [
          el('option', { value: '' }, ['Toate judetele']),
          ...judete.map((j) => el('option', { value: j }, [j])),
        ]);
        sel.value = judet;
        filtre.appendChild(sel);
      }
    }

    function filtrate() {
      const azi = new Date();
      azi.setHours(0, 0, 0, 0);
      const luni = new Date(azi);
      luni.setDate(azi.getDate() - ((azi.getDay() + 6) % 7));
      const duminica = new Date(luni);
      duminica.setDate(luni.getDate() + 6);
      return rows.filter((r) => {
        if (judet && (r.jud || '').toUpperCase() !== judet) return false;
        // Comanda cu PV facut dispare din lista soferilor (cerut 02.10): PV-ul ajunge in GestiuneEE
        // si ramane pe telefon in „Istoric documente”
        if (locatiile(r).every((L) => L[0].pv_facut_de)) return false;   // s32: dispare cand fiecare locatie are PV
        const d = parseDay(r.data);
        if (!d) return perioada === 'toate';
        // "Azi" cuprinde si comenzile ramase din zilele trecute (inca fara PV = V)
        if (perioada === 'azi') return d <= azi;
        if (perioada === 'sapt') return d <= duminica;
        return true;
      });
    }

    // v86: comanda de azi e „preluata” cand cineva a apasat Am preluat (in baza sau pe telefonul asta)
    const aziI = () => isoOf(new Date());
    const preluata = (c) => [c, ...(c.extra || [])].some((x) => x.preluat_de) || preluateLocal().has(c.id);
    const faraPv = (r) => !locatiile(r).every((L) => L[0].pv_facut_de);
    // Starea filei Comenzi (Șofer EE): de azi nepreluate (fundal verde + sunet), de azi preluate (chenar verde),
    // in restul saptamanii, de maine pana duminica (chenar portocaliu). Cele din urma nu se iau in calcul.
    function stareFila() {
      if (!onStare) return;
      const azi = parseDay(aziI());
      const duminica = new Date(azi); duminica.setDate(azi.getDate() + (7 - azi.getDay()) % 7);
      const active = rows.filter(faraPv);
      const deAzi = active.filter((r) => r.data === aziI());
      onStare({
        nepreluate: deAzi.filter((r) => !preluata(r)).map((r) => r.id),
        azi: deAzi.length,
        sapt: active.filter((r) => { const d = parseDay(r.data); return d && d > azi && d <= duminica; }).length,
      });
    }
    async function preiau(c) {
      const toate = [c, ...(c.extra || [])];
      preluateAdauga(toate.map((x) => x.id));
      renderLista();
      try {
        const sb = await getSupabase();
        for (const x of toate) {
          const { data, error } = await sb.rpc('preia_comanda', { p_id: x.id, p_preiau: true });
          if (!error && data && data[0]) { x.preluat_de = data[0].preluat_de; x.preluat_la = data[0].preluat_la; }
        }
      } catch (e) { /* fara semnal: ramane preluata pe telefon */ }
      renderLista();
    }
    function btnPreiau(c) {
      if (c.data !== aziI() || preluata(c)) return null;
      return el('button', { class: 'btn ca-btn ca-preiau', onclick: (e) => { e.stopPropagation(); preiau(c); } }, ['✋ Am preluat']);
    }

    async function deschidePv(c, items) {
      const processType = TIP_PV[c.tip_miscare];
      if (!processType) return;
      const L = items || locatiile(c)[0];   // s32: PV-ul unei locatii, cu toate produsele ei
      const c0 = L[0];
      await openProcessVerbalForm({ driver, car, depot, processType, prefill: prefillDin(Object.assign({}, c0, { tip_miscare: c.tip_miscare, serii: c0.serii, serii_punct: c0.serii_punct }), L), miscareId: c0.id, locatieCod: c0.locatie_cod || null });
      load(true);
    }

    function card(c) {
      const pvType = TIP_PV[c.tip_miscare] || c.tip_miscare;
      const accent = accentFor(pvType);
      const tipLabel = c.tip_miscare === pvType ? pvType : `${c.tip_miscare} → PV ${pvType}`;
      const adresa = [c.jud, c.loc, c.sat].filter(Boolean).join(', ');

      // Comenzile de AZI se vad intregi; cele din alte zile, restranse (tip + client | localitate - judet)
      const alteZile = c.data !== isoOf(new Date());
      if (alteZile && !deschise.has(c.id)) {
        const unde = [c.loc, c.jud ? String(c.jud).toUpperCase() : ''].filter(Boolean).join(' - ');
        return el('div', { class: 'ca-card ca-restrans', style: `border-left-color:${accent}`, onclick: () => { deschise.add(c.id); renderLista(); } }, [
          el('div', { class: 'ca-tip ca-tip-rand', style: `color:${accent}` }, [el('span', {}, [tipLabel]), el('span', { class: 'ca-sageata' }, ['▾'])]),
          el('div', { class: 'ca-rezumat' }, [[c.client || '—', unde, c.ora || ''].filter(Boolean).join('  |  ')]),   // v96: + ora
          c.pv_facut_de ? el('div', { class: 'ca-stare ca-pv' }, [`✔ PV facut de ${c.pv_facut_de}`]) : null,
        ]);
      }
      const produs = `${Math.abs(Number(c.buc) || 0)} buc ${[prodN(c.produs, c.buc), c.model].filter(Boolean).join(' ')}`.trim();
      const locs = locatiile(c);
      const prodX = (x) => `${Math.abs(Number(x.buc) || 0)} buc ${[prodN(x.produs, x.buc), x.model].filter(Boolean).join(' ')}`.trim() + (x.accesorii ? ` · ${accScurt(x.accesorii)}` : '');
      const serv = [c.frecv_serv, c.zi_servisare ? String(c.zi_servisare).replace(/,/g, ', ') : '', c.traseu || ''].filter(Boolean).join(', ');

      const eu = c.preluat_de && c.preluat_de === driver.name;
      const stare = [];
      if (c.pv_facut_de) stare.push(el('div', { class: 'ca-stare ca-pv' }, [`✔ PV facut de ${c.pv_facut_de}, ${oraDin(c.pv_facut_la)}`]));
      if (c.preluat_de) stare.push(el('div', { class: 'ca-stare' }, [`👤 Preluat de ${eu ? 'tine' : c.preluat_de}, ${oraDin(c.preluat_la)}`]));

      const btnPv = el('button', { class: 'btn btn-primary ca-btn', onclick: (e) => { e.stopPropagation(); deschidePv(c); } }, ['📄 Creează PV']);
      // „Preiau eu” a fost scos (02.10): PV-ul spune cine a facut comanda
      const actiuni = el('div', { class: 'ca-actiuni' }, [btnPreiau(c), btnPv]);

      // s32: mai multe locatii pe aceeasi comanda (Primaria) — fiecare locatie cu PV-ul ei
      if (locs.length > 1) {
        const blocuri = locs.map((L, i) => {
          const x0 = L[0];
          const facut = x0.pv_facut_de;
          return el('div', { class: 'ca-linie', style: 'margin-top:8px;padding-top:6px;border-top:1px dashed rgba(0,0,0,.15)' }, [
            el('div', {}, [`📍 ${i + 1}) `, [x0.jud, x0.loc, x0.sat].filter(Boolean).join(', '), x0.locatie_cod ? ` · ${x0.locatie_cod}` : '']),
            ...L.map((x) => el('div', {}, ['📦 ', prodX(x)])),
            x0.pers_resp || x0.telefon ? el('div', {}, ['☎ ', x0.pers_resp || '', x0.telefon ? ' · ' : '', x0.telefon ? el('a', { href: `tel:${String(x0.telefon).replace(/[^\d+]/g, '')}`, onclick: (e) => e.stopPropagation() }, [x0.telefon]) : null]) : null,
            facut
              ? el('div', { class: 'ca-stare ca-pv' }, [`✔ PV facut de ${facut}, ${oraDin(x0.pv_facut_la)}`])
              : el('button', { class: 'btn btn-primary ca-btn', style: 'margin-top:6px', onclick: (e) => { e.stopPropagation(); deschidePv(c, L); } }, [`📄 Creează PV · locația ${i + 1}`]),
          ]);
        });
        return el('div', { class: 'ca-card', style: `border-left-color:${accent}` }, [
          alteZile
            ? el('div', { class: 'ca-tip ca-tip-rand', style: `color:${accent}`, onclick: (e) => { e.stopPropagation(); deschise.delete(c.id); renderLista(); } }, [el('span', {}, [tipLabel]), el('span', { class: 'ca-sageata' }, ['▴ restrânge'])])
            : el('div', { class: 'ca-tip', style: `color:${accent}` }, [tipLabel]),
          el('div', { class: 'ca-client' }, [c.client || '—']),
          oraRand(c), ridicareRand(c),   // v96
          el('div', { class: 'ca-linie' }, [`📍 ${locs.length} locații · ${locs.filter((L) => L[0].pv_facut_de).length} cu PV`]),
          btnPreiau(c) ? el('div', { class: 'ca-actiuni' }, [btnPreiau(c)]) : null,
          c.preluat_de ? el('div', { class: 'ca-stare' }, [`👤 Preluat de ${c.preluat_de === driver.name ? 'tine' : c.preluat_de}, ${oraDin(c.preluat_la)}`]) : null,
          serv ? el('div', { class: 'ca-linie' }, ['🔁 Servisare: ', serv]) : null,
          c.observatii ? el('div', { class: 'ca-linie ca-obs' }, ['📝 ', c.observatii]) : null,
          ...blocuri,
        ]);
      }
      return el('div', { class: 'ca-card', style: `border-left-color:${accent}`, onclick: () => deschidePv(c) }, [
        alteZile
          ? el('div', { class: 'ca-tip ca-tip-rand', style: `color:${accent}`, onclick: (e) => { e.stopPropagation(); deschise.delete(c.id); renderLista(); } }, [el('span', {}, [tipLabel]), el('span', { class: 'ca-sageata' }, ['▴ restrânge'])])
          : el('div', { class: 'ca-tip', style: `color:${accent}` }, [tipLabel]),
        el('div', { class: 'ca-client' }, [c.client || '—']),
        oraRand(c), ridicareRand(c),   // v96
        adresa ? el('div', { class: 'ca-linie' }, ['📍 ', adresa]) : null,
        ...locs[0].map((x) => el('div', { class: 'ca-linie' }, ['📦 ', prodX(x)])),   // s32: toate produsele comenzii
        seriiText(c.serii) ? el('div', { class: 'ca-linie' }, ['🔢 Serii de ridicat: ', seriiText(c.serii)]) : null,
        c.tip_miscare === 'REDUCERE' && seriiText(c.serii_punct) ? el('div', { class: 'ca-linie' }, ['📍 Pe punct acum: ', seriiText(c.serii_punct)]) : null,
        serv ? el('div', { class: 'ca-linie' }, ['🔁 Servisare: ', serv]) : null,
        c.pers_resp || c.telefon
          ? el('div', { class: 'ca-linie' }, [
              '☎ ',
              c.pers_resp || '',
              c.telefon ? ' · ' : '',
              c.telefon ? el('a', { href: `tel:${String(c.telefon).replace(/[^\d+]/g, '')}`, onclick: (e) => e.stopPropagation() }, [c.telefon]) : null,
            ])
          : null,
        c.observatii ? el('div', { class: 'ca-linie ca-obs' }, ['📝 ', c.observatii]) : null,
        ...stare,
        actiuni,
      ]);
    }

    function renderLista() {
      stareFila();
      status.textContent = statusText;
      status.classList.toggle('ca-offline', offline);
      lista.innerHTML = '';
      const vizibile = filtrate();
      if (!vizibile.length) {
        lista.appendChild(el('div', { class: 'empty-state' }, [rows.length ? 'Nicio comanda pentru filtrul ales.' : 'Nu exista comenzi active.']));
        return;
      }
      const aziIso = isoOf(new Date());
      let ziCurenta = null;
      vizibile.forEach((c) => {
        if (c.data !== ziCurenta) {
          ziCurenta = c.data;
          const d = parseDay(c.data);
          const titlu = d ? `${weekdayLabelRo(d, true)} ${formatDateRo(d)}` : 'FARA DATA';
          const eticheta = c.data === aziIso ? ' · AZI' : c.data < aziIso ? ' · RAMASA' : '';
          lista.appendChild(el('div', { class: 'ca-zi' }, [`—— ${titlu}${eticheta} ——`]));
        }
        lista.appendChild(card(c));
      });
    }

    async function load(fromCloud) {
      if (fromCloud) {
        refreshBtn.disabled = true;
        try {
          rows = await citesteDinCloud();
          offline = false;
          statusText = `Actualizat la ${oraDin(new Date().toISOString())}`;
        } catch (e) {
          const cached = await MetaRepo.get(CACHE_KEY).catch(() => null);
          rows = cached?.value?.rows || rows;
          offline = true;
          statusText = cached?.value?.at ? `Fara semnal — lista din ${oraDin(cached.value.at)}` : 'Fara semnal — nu am inca lista de comenzi.';
        }
        refreshBtn.disabled = false;
      } else {
        const cached = await MetaRepo.get(CACHE_KEY).catch(() => null);
        rows = cached?.value?.rows || [];
        statusText = cached?.value?.at ? `Se actualizeaza… (lista din ${oraDin(cached.value.at)})` : 'Se incarca…';
      }
      rows = grupeaza(rows);   // s32
      renderFiltre();
      renderLista();
    }

    const faraComanda = el('button', { class: 'btn btn-outline btn-block', onclick: () => onFaraComanda && onFaraComanda() }, ['📄 PV fara comanda / Cereri']);
    const statusRow = embedded ? el('div', { class: 'ca-embed-status' }, [status, refreshBtn]) : status;
    screen.appendChild(el('div', { class: 'screen-scroll' }, [filtre, statusRow, lista]));
    if (!embedded) screen.appendChild(el('div', { class: 'bottom-actions' }, [faraComanda]));
    screen.reload = () => load(true);

    // s33 / v80: lista se actualizeaza singura la 20 s (doar daca s-a schimbat ceva; fara semnal ramane lista salvata)
    let ultim = null;
    const tic = setInterval(async () => {
      if (!screen.isConnected) { clearInterval(tic); return; }
      if (document.hidden || !navigator.onLine) return;
      try {
        const noi = await citesteDinCloud();
        const semn = JSON.stringify(noi);
        offline = false;
        statusText = `Actualizat la ${oraDin(new Date().toISOString())}`;
        if (semn !== ultim) { ultim = semn; rows = grupeaza(noi); renderFiltre(); renderLista(); }
        else status.textContent = statusText;
      } catch (e) { /* fara semnal: ramane lista de acum */ }
    }, 20000);

    load(false).then(() => load(true));
    return screen;
  })();
}
