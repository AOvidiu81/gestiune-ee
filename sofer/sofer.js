// sofer.js — „Șofer EE”: aplicatia unica a soferilor (Rută · PV-uri · Comenzi).
//
// Refoloseste direct modulele aplicatiei de PV-uri (../pv/js/), fara copii:
// <base href="../pv/"> din index.html face ca imaginile, css-ul si sabloanele
// PDF sa se incarce ca in /pv/. Fiind aceeasi origine, login-ul (cheia
// 'ee-pv-auth'), IndexedDB-ul si numerotarea PV-urilor sunt comune cu /pv/.
//
// Pornire: login (tinut minte) -> in fiecare dimineata „Alege un coleg” ->
// pagina „Ziua de azi” (masina + km obligatorii; traseu, zi, zona, ordine) ->
// „Generează ruta” sau „Azi la depozit” (s49) -> cele 3 file.
//   Rută    = aplicatia de rute (../ruta/?sofer=1) intr-un cadru; primeste datele
//             din „Ziua de azi” si sare peste ecranul ei de start
//   PV-uri  = tipurile de PV + Cereri + Istoric (doar soferul principal + masina)
//   Comenzi = comenzile active (screens-comenzi.js, varianta embedded)

import { el, APP_VERSION as PV_VERSION, forceUpdateApp } from '../pv/js/utils.js';
import { replaceRoot, pushScreen, popAll } from '../pv/js/router.js';
import { DriverRepo, CarRepo, DepotRepo } from '../pv/js/db.js';
import { runLoginGate } from '../pv/js/screens-login.js';
import { getCurrentProfile, saveOwnSignature, saveOwnPhoto, syncMasterData, getTodayBirthdays, getSupabase, listDriversForLogin, signOut, flushPvQueue, pvQueueCount } from '../pv/js/auth.js';
import { tile, openModal, primaryButton, outlineButton, sectionCard, captureSignature, confirmDialog, showToast, fereastraFirma } from '../pv/js/components.js';
import { blobToDataUrl } from '../pv/js/utils.js';
import { PROCESS_TYPES, COMPANY_INFO } from '../pv/js/catalog-defaults.js';
import { openProcessVerbalForm } from '../pv/js/screens-pv-form.js';
import { openCereriMenu } from '../pv/js/screens-cereri.js';
import { openHistoryScreen } from '../pv/js/screens-history.js';
import { buildComenziActive } from '../pv/js/screens-comenzi.js';
import { openSettingsScreen } from '../pv/js/screens-setup.js';

export const SOFER_VERSION = 's85';

const KEY_ZI = 'ee-sofer-zi'; // ziua deschisa: { zi, coleg, carId, km, trasee, zile, zona, ordine, ruta }
const KEY_ULTIMA = 'ee-sofer-ultima'; // ultimele alegeri (masina, traseu, zona) — precompletare
const KEY_LISTE = 'ee-sofer-liste'; // colegi, trasee, zone, saptamani — pentru pornirea fara semnal
const KEY_FILA = 'ee-sofer-fila'; // ultima fila deschisa
const KEY_INCEPUT = 'ee-sofer-inceput'; // inceputul zilei netrimis inca in GestiuneEE (tabelul inceput_zi)
const KEY_START = 'ee-sofer-start'; // { zi, sofer, oraStart } — prima deschidere a zilei, ramane si dupa deconectare
const KEY_LOGAT = 'ee-sofer-logat'; // ziua in care s-a ales soferul; zi noua -> din nou „Cine ești?”
const FILE = ['ruta', 'pv', 'comenzi'];
const PROCESS_ICONS = { pin: '📍', truck: '🚚', wrench: '🔧', block: '⛔', invoice: '🧾' };
const ZILE = [
  { v: 'Luni', t: 'Lun.' }, { v: 'Marti', t: 'Mar.' }, { v: 'Miercuri', t: 'Mie.' }, { v: 'Joi', t: 'Joi' },
  { v: 'Vineri', t: 'Vin.' }, { v: 'Sambata', t: 'Sâm.' }, { v: 'Duminica', t: 'Dum.' },
];
const ZI_DIN_DATA = ['Duminica', 'Luni', 'Marti', 'Miercuri', 'Joi', 'Vineri', 'Sambata'];

const stare = { driver: null, car: null, depot: null, drivers: [], cars: [], depots: [], zi: null };
let ui = null; // legatura cu ecranul cu file, dupa ce e construit

// s45 (14.10): fila Rută (cadrul ../ruta/) nu mai intra anonim in baza — ia de aici tokenul soferului logat
window.eeSoferToken = async () => {
  try { const sb = await getSupabase(); const { data } = await sb.auth.getSession(); return data?.session?.access_token || null; } catch (e) { return null; }
};

// ---------- s43: alerta sonora pentru comenzile de AZI nepreluate (cerut de Ovidiu, 14.10) ----------
// La primirea comenzii: sunet imediat, apoi dupa 10 s, 30 s, 1 min, apoi la ALERTA_REPETA,
// pana cand soferul apasa „Am preluat”. O comanda noua porneste din nou sirul.
const ALERTA_PASI = [10, 30, 60]; // secunde
const ALERTA_REPETA = 300; // 5 minute (proba la 10 s confirmata de Ovidiu 14.10)
const alerta = { ids: new Set(), pas: 0, ceas: null };
let actx = null;
function audio() {
  if (!actx) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; try { actx = new A(); } catch (e) { return null; } }
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}
// Telefonul lasa sunetul doar dupa o atingere a ecranului; prima atingere il deblocheaza
document.addEventListener('pointerdown', () => audio(), { passive: true });
async function sunetAlerta() {
  try { navigator.vibrate && navigator.vibrate([120, 80, 120]); } catch (e) {}
  const a = audio(); if (!a) return;
  try { if (a.state !== 'running') await a.resume(); } catch (e) { return; }
  if (a.state !== 'running') return;
  const t0 = a.currentTime + 0.03;
  // trei note blande, urcand (mi - la - do), cu stingere lenta
  [[659.25, 0], [880, 0.17], [1046.5, 0.34]].forEach(([f, d]) => {
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.2, t0 + d + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.9);
    o.connect(g); g.connect(a.destination);
    o.start(t0 + d); o.stop(t0 + d + 0.95);
  });
}
function alertaProgrameaza() {
  clearTimeout(alerta.ceas); alerta.ceas = null;
  if (!alerta.ids.size) return;
  const sec = alerta.pas < ALERTA_PASI.length ? ALERTA_PASI[alerta.pas] : ALERTA_REPETA;
  alerta.ceas = setTimeout(() => { alerta.pas++; sunetAlerta(); alertaProgrameaza(); }, sec * 1000);
}
function alertaComenzi(nepreluate) {
  const noi = nepreluate.filter((id) => !alerta.ids.has(id));
  alerta.ids = new Set(nepreluate);
  if (!alerta.ids.size) { clearTimeout(alerta.ceas); alerta.ceas = null; alerta.pas = 0; return; }
  if (noi.length) { alerta.pas = 0; sunetAlerta(); alertaProgrameaza(); }
}

// ---------- mici ajutoare ----------
function aziIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// „vin 02-oct.-2026”
function dataScurta(d = new Date()) {
  const zi = ['dum', 'lun', 'mar', 'mie', 'joi', 'vin', 'sâm'][d.getDay()];
  const luna = ['ian.', 'feb.', 'mar.', 'apr.', 'mai', 'iun.', 'iul.', 'aug.', 'sep.', 'oct.', 'nov.', 'dec.'][d.getMonth()];
  return `${zi} ${String(d.getDate()).padStart(2, '0')}-${luna}-${d.getFullYear()}`;
}
function citeste(k) {
  try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; }
}
function scrie(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
}
const eticheta = (c) => `${c.marca} - ${c.numar}`;
// s49: ziua la depozit fara masina — PV-urile facute de acolo au „DEPOZIT” in loc de masina
const FARA_MASINA = { id: null, marca: 'DEPOZIT', numar: 'DEPOZIT' };
const ctx = () => ({ driver: stare.driver, car: stare.car || (stare.zi?.depozit ? FARA_MASINA : null), depot: stare.depot });
const numeEchipa = (coleg) => [stare.driver?.name, coleg].filter(Boolean).join(' + ');

// Acelasi criteriu ca in screens-home.js: depozitul alocat soferului din
// GestiuneEE, altfel cel Principal.
function depozitPentru(driver, depots) {
  if (driver?.depotId) {
    const m = depots.find((d) => d.id === driver.depotId);
    if (m) return m;
  }
  return depots.find((d) => d.depotType === 'principal') || depots[0] || null;
}

async function incarcaLocal() {
  const [drivers, cars, depots] = await Promise.all([DriverRepo.getAll(), CarRepo.getAll(), DepotRepo.getAll()]);
  Object.assign(stare, { drivers, cars, depots });
  stare.driver = drivers[0] || null; // dupa login exista un singur sofer local: contul propriu
  stare.depot = depozitPentru(stare.driver, depots);
  if (stare.car) stare.car = cars.find((c) => c.id === stare.car.id) || null;
}

async function resincronizeaza() {
  try {
    const p = await getCurrentProfile();
    if (p) await syncMasterData(p);
  } catch (e) { /* fara semnal: ramane ce e local */ }
}

// ---------- listele pentru „Ziua de azi” (colegi, trasee, zone, saptamani) ----------
// Traseul evenimentelor: se poate bifa langa orice traseu, in orice zi, pe orice masina
const TRASEU_EV = 'Traseu-EV';
const RUTA_LIBERA = 'Rută liberă';   // s77: aceeași valoare și în ../ruta/ (RUTA_LIBERA)
function listeImplicite() {
  return { colegi: [], trasee: ['Traseu I', 'Traseu II', 'Traseu III', TRASEU_EV], traseeInfo: {}, zone: [], saptamani: [], ...(citeste(KEY_LISTE) || {}) };
}

// s83 (hotărât de Ovidiu, 24.12): mașina de sub traseu = ultima cu care s-a mers pe el. Mașina trecută pe alt traseu într-o ZI ULTERIOARĂ dispare
// de pe cel vechi; pe două trasee în aceeași zi rămâne la amândouă. Ruta liberă și Traseu-EV nu schimbă nimic. Aceeași regulă e în GestiuneEE (trMasini).
function masiniPeTrasee(rute) {   // rute = cea mai nouă prima
  const ult = {}, zi = {};
  rute.forEach((s) => {
    const T = String(s.last_masina || '').split('+').map((x) => x.trim()).filter((x) => x && x !== 'TOATE' && x !== RUTA_LIBERA && x !== TRASEU_EV);
    if (!T.length || !s.vehicle_plate) return;
    T.forEach((t) => { if (!ult[t]) ult[t] = s; });
    if (!zi[s.vehicle_plate] || s.session_date > zi[s.vehicle_plate]) zi[s.vehicle_plate] = s.session_date;
  });
  const out = {};
  Object.entries(ult).forEach(([t, s]) => { if (zi[s.vehicle_plate] <= s.session_date) out[t] = s.vehicle_plate; });
  return out;
}

async function incarcaListe() {
  const liste = listeImplicite();
  const cuLimita = (p) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => setTimeout(() => r(null), 6000))]);
  try {
    const sb = await getSupabase();
    const [colegi, clienti, sesiuni, tr, rute] = await Promise.all([
      cuLimita(listDriversForLogin()),
      cuLimita(sb.from('clients').select('masina')),
      cuLimita(sb.from('route_sessions').select('zona').not('zona', 'is', null).order('created_at', { ascending: false }).limit(300)),
      cuLimita(sb.from('trasee').select('nume,nota,ordine,activ')),
      cuLimita(sb.from('route_sessions').select('session_date,vehicle_plate,last_masina,created_at').order('created_at', { ascending: false }).limit(200)),   // s83
    ]);
    if (tr?.data) {
      const vechi = liste.traseeInfo || {}, mas = rute?.data ? masiniPeTrasee(rute.data) : null;   // fara raspuns: ramane ce se stia
      liste.traseeInfo = {};
      tr.data.forEach((r) => { liste.traseeInfo[r.nume] = { masina: (mas ? mas[r.nume] : vechi[r.nume]?.masina) || '', nota: r.nota || '', ordine: r.ordine ?? 99, activ: r.activ !== false }; });
    }
    if (colegi?.drivers?.length) liste.colegi = colegi.drivers.map((d) => d.full_name).filter(Boolean);
    if (clienti?.data?.length) {
      const t = new Set(liste.trasee);
      clienti.data.forEach((r) => { if (r.masina) t.add(String(r.masina).trim()); });
      t.add(TRASEU_EV);
      Object.entries(liste.traseeInfo || {}).forEach(([n, i]) => { if (i.activ) t.add(n); else t.delete(n); });
      t.add(TRASEU_EV);
      const ord = (n) => liste.traseeInfo?.[n]?.ordine ?? (n === TRASEU_EV ? 999 : 500);
      liste.trasee = [...t].sort((a, b) => ord(a) - ord(b) || (a === TRASEU_EV) - (b === TRASEU_EV) || a.length - b.length || a.localeCompare(b));
    }
    if (sesiuni?.data) liste.zone = [...new Set(sesiuni.data.map((r) => String(r.zona || '').trim().toUpperCase()).filter(Boolean))].sort();
    scrie(KEY_LISTE, liste);
  } catch (e) { /* fara semnal: ramane ce e tinut minte */ }
  return liste;
}

// v6.18: săptămâni LUNI–DUMINICĂ. Cod = an*100 + W (ex. 202642), calculat, fără week_meta.
// 25.12.2026 (cerut de Ovidiu): ordinea calendarului, ca la „Week Nr.” de sus (ISO): 28.12.2026–03.01.2027 = W53 (202653), 04.01.2027 = W1 (202701).
// W1 = săptămâna în care cade 4 ianuarie; o săptămână are un singur număr. (Până acum: săptămâna cu 1 ianuarie era W1 a anului nou.)
function sIso(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function sLuni1(an){ const d = new Date(an, 0, 4, 12); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; }
function sCod(iso){ const [a, l, z] = String(iso).slice(0, 10).split("-").map(Number), d = new Date(a, l - 1, z, 12);
  const an = d >= sLuni1(a + 1) ? a + 1 : d < sLuni1(a) ? a - 1 : a;
  return an * 100 + Math.floor(Math.round((d - sLuni1(an)) / 864e5) / 7) + 1; }
function sStart(cod){ const d = sLuni1(Math.floor(cod / 100)); d.setDate(d.getDate() + 7 * (cod % 100 - 1)); return d; }
function sInfo(cod){ const s = sStart(cod), e = new Date(s); e.setDate(e.getDate() + 6); return { num: cod, start: sIso(s), end: sIso(e) }; }
function sMuta(cod, n){ const s = sStart(cod); s.setDate(s.getDate() + 7 * n); return sCod(sIso(s)); }
function sAn(an){ const L = [], sf = sCod(an + "-12-28"); let c = an * 100 + 1; while(L.length < 60){ L.push(c); if(c === sf) break; c = sMuta(c, 1); } return L; }
// Aceeasi regula ca in aplicatia de rute: saptamana in care cade ziua de azi (s47: calculata, cod 202642)
function optiuniOrdine() {
  const opt = [
    { v: 'depot', t: '🧭 GPS optimizat (start/retur Depozit)' },
    { v: '', t: '✖ Ordine normală (alfabetic)' },
  ];
  const cur = sCod(aziIso());
  const scurt = (iso) => { const [, m, d] = iso.split('-'); return `${Number(d)}.${m}`; };
  const nume = ['săptămâna aceasta', 'săptămâna trecută', 'acum 2 săptămâni', 'acum 3 săptămâni', 'acum 4 săptămâni'];
  for (let i = 0; i <= 4; i++) {
    const w = sInfo(sMuta(cur, -i));
    opt.push({ v: String(w.num), t: `🕐 Cu istoric: ${nume[i]} — W${w.num % 100} (${scurt(w.start)}–${scurt(w.end)})` });
  }
  return opt;
}

async function checkBirthdays() {
  const names = await getTodayBirthdays();
  if (!names.length) return;
  const message = names.length === 1 ? `La multi ani, ${names[0]}! 🎉` : `La multi ani, ${names.join(' si ')}! 🎉`;
  await openModal({
    title: '🎂 Zi de nastere',
    bodyNode: el('div', { style: 'text-align:center;font-size:16px;font-weight:700;padding:6px 0' }, [message]),
    actions: [{ label: 'Multumesc!', value: true, primary: true }],
  });
}

// A ales gresit numele: deconectare locala si inapoi la „Cine ești?”
async function altSofer() {
  try { await signOut(); } catch (e) {}
  try { localStorage.removeItem(KEY_LOGAT); localStorage.removeItem(KEY_ZI); } catch (e) {}
  location.reload();
}

// ---------- ferestre mici ----------
// „Alege un coleg”: ceilalti soferi + „Sunt singur”, apoi OK. Intoarce numele colegului sau ''.
async function alegeColeg(colegi, curent, cuInapoi) {
  let ales = curent || '';
  const lista = el('div', { class: 'sofer-colegi' });
  const optiuni = [...colegi.filter((n) => n && n !== stare.driver.name).map((n) => ({ v: n, t: `👤 ${n}` })), { v: '', t: '🙋 Sunt singur' }];
  if (ales && !optiuni.some((o) => o.v === ales)) ales = '';
  const butoane = optiuni.map((o) => {
    const b = el('button', { class: 'sofer-coleg', onclick: () => { ales = o.v; marcheaza(); } }, [o.t]);
    lista.appendChild(b);
    return { o, b };
  });
  function marcheaza() { butoane.forEach(({ o, b }) => b.classList.toggle('on', o.v === ales)); }
  marcheaza();
  const actions = [{ label: 'OK', value: true, primary: true }];
  if (cuInapoi) actions.unshift({ label: '← Nu sunt eu', value: 'inapoi' });
  const ok = await openModal({ title: cuInapoi ? `Bună, ${stare.driver.name}! Alege un coleg` : 'Alege un coleg', bodyNode: lista, actions });
  if (ok === 'inapoi') { await altSofer(); return curent || ''; }
  return ok ? ales : (curent || '');
}

function campNumar(titlu, valoare) {
  const input = el('input', { class: 'field-input', type: 'number', inputmode: 'numeric', min: '0', placeholder: 'ex. 125430' });
  if (valoare !== undefined && valoare !== null && valoare !== '') input.value = String(valoare);
  return { nod: el('div', { class: 'field' }, [el('label', { class: 'field-label' }, [titlu]), input]), input };
}
function campMasina(titlu, idAles, faraId) {
  const sel = el('select', { class: 'field-input' });
  sel.appendChild(el('option', { value: '' }, ['— alege mașina —']));
  stare.cars.filter((c) => c.id !== faraId).forEach((c) => sel.appendChild(el('option', { value: String(c.id) }, [`🚚 ${eticheta(c)}`])));
  if (idAles !== undefined && idAles !== null) sel.value = String(idAles);
  return { nod: el('div', { class: 'field' }, [el('label', { class: 'field-label' }, [titlu]), sel]), sel };
}
const masinaDupaId = (v) => (v === undefined || v === null || v === '' ? null : stare.cars.find((c) => String(c.id) === String(v)) || null);
const kmValid = (v) => /^\d+$/.test(String(v).trim());

// Fereastra cu campuri si validare; `valori()` intoarce rezultatul sau un text de eroare.
async function fereastraCuCampuri({ title, noduri, okLabel, valori }) {
  const eroare = el('div', { class: 'field-error' }, ['']);
  const corp = el('div', {}, [...noduri, eroare]);
  for (;;) {
    const ok = await openModal({
      title,
      bodyNode: corp,
      actions: [{ label: 'Renunță', value: false }, { label: okLabel, value: true, primary: true }],
    });
    if (!ok) return null;
    const r = valori();
    if (typeof r !== 'string') return r;
    eroare.textContent = r;
  }
}

// ---------- ecranele de pornire ----------
function ecranDateLipsa(lipsa) {
  return new Promise((resolve) => {
    replaceRoot(() => {
      const screen = el('div', { class: 'screen' });
      const card = sectionCard('Configurare incompletă', [
        el('div', { style: 'color:var(--ink-soft);font-size:14px;margin-bottom:16px;line-height:1.5' }, [
          `Lipsește: ${lipsa.join(', ')}. Anunță administratorul, apoi apasă „Reîncearcă”.`,
        ]),
        primaryButton('Reîncearcă', async () => { await resincronizeaza(); resolve(); }),
      ]);
      screen.appendChild(el('div', { class: 'screen-scroll' }, [card]));
      return screen;
    });
  });
}

// Pagina „Ziua de azi”. `initial` = valorile de pornire; `gata(z)` primeste ziua completata;
// `inapoi` (optional) = renuntare, cand pagina e deschisa din aplicatie.
function construiesteZiua({ initial, liste, gata, inapoi, cereColeg, nota }) {
  const z = { coleg: '', carId: null, km: '', trasee: [], zile: [], zona: '', ordine: 'depot', ruta: false, ...initial };
  const screen = el('div', { class: 'screen' });
  if (inapoi) {
    screen.appendChild(el('div', { class: 'topbar' }, [
      el('button', { class: 'icon-btn', onclick: () => inapoi() }, ['←']),
      el('div', { class: 'topbar-title' }, [`Ziua de azi · ${dataScurta()}`]),
      el('div', { class: 'topbar-spacer' }),
    ]));
  }

  const echipa = el('button', { class: 'sofer-echipa', title: 'Schimbă colegul' }, ['']);
  const arataEchipa = () => { echipa.textContent = `👥 ${numeEchipa(z.coleg)}${z.coleg ? '' : ' (singur)'}  ✎`; };
  echipa.addEventListener('click', async () => { z.coleg = await alegeColeg(liste.colegi, z.coleg); arataEchipa(); });
  arataEchipa();

  const masina = campMasina('Mașina *', z.carId);
  const km = campNumar('Km bord *', z.km);
  if (z.kmBlocat) { km.input.readOnly = true; km.input.style.opacity = '0.75'; }   // s54: ruta continuă pe alt telefon — km de dimineață

  // s69 (cerut de Ovidiu, 03.12): butoane cu colturi de 8px, alese = fundal verde (fara bifa), asezate egal pe latime;
  // sub traseu scrie mic ultima masina cu care s-a mers pe el (s83) — doar informativ
  // s77: `singur` = valoarea care se alege SINGURĂ (Rută liberă): o bifezi → celelalte se debifează; bifezi alta → ea se debifează
  function bife(valori, alese, clsRand, laSchimbare, singur) {
    const rand = el('div', { class: 'sofer-bife ' + (clsRand || '') });
    const set = new Set(alese), btn = {};
    if (singur && set.has(singur) && set.size > 1) set.delete(singur);
    const deseneaza = () => Object.entries(btn).forEach(([v, b]) => b.classList.toggle('on', set.has(v)));
    valori.forEach(({ v, t, sub, cls }) => {
      const b = el('button', { class: 'sofer-bifa' + (cls ? ' ' + cls : ''), type: 'button' }, [el('span', { class: 'sofer-bifa-t' }, [t]), sub ? el('span', { class: 'sofer-bifa-sub' }, [sub]) : null]);
      btn[v] = b;
      b.addEventListener('click', () => {
        if (set.has(v)) set.delete(v);
        else { if (singur && v === singur) set.clear(); else if (singur) set.delete(singur); set.add(v); }
        deseneaza(); laSchimbare?.();
      });
      rand.appendChild(b);
    });
    deseneaza();
    return { nod: rand, valori: () => valori.map((x) => x.v).filter((v) => set.has(v)) };
  }
  const infoTr = liste.traseeInfo || {};
  const subTr = (t) => infoTr[t]?.masina || infoTr[t]?.nota || (t === TRASEU_EV ? 'evenimente' : '\u00a0');
  // s77 (cerut de Ovidiu, 18.12): „Rută liberă” — toți clienții activi, cei mai apropiați de mașină sus; oricare mașină, și două deodată
  const trLista = liste.trasee.map((t) => ({ v: t, t, sub: subTr(t) })).concat([{ v: RUTA_LIBERA, t: '🧭 ' + RUTA_LIBERA, sub: 'toți clienții · cei mai apropiați sus · oricare mașină', cls: 'sofer-bifa-lib' }]);
  const trasee = bife(trLista, z.trasee, liste.trasee.length <= 4 ? 'sofer-bife-tr4' : 'sofer-bife-tr3', () => arataInfoMasina(), RUTA_LIBERA);
  const zile = bife(ZILE, z.zile, 'sofer-bife-zile');
  // informare (nu blocheaza nimic): masina aleasa azi difera de ultima masina a traseului bifat
  const infoMasina = el('div', { class: 'sofer-info-masina' }, ['']);
  function arataInfoMasina() {
    const car = masinaDupaId(masina.sel.value);
    const l = car ? trasee.valori().filter((t) => infoTr[t]?.masina && infoTr[t].masina !== car.numar) : [];
    infoMasina.textContent = l.length ? 'ℹ️ ' + l.map((t) => `Ultima dată ${t} a mers cu ${infoTr[t].masina}`).join('; ') + `. Azi: ${car.numar}. Poți continua.` : '';
    infoMasina.style.display = l.length ? '' : 'none';
  }
  masina.sel.addEventListener('change', arataInfoMasina);
  arataInfoMasina();
  // s83 (cerut de Ovidiu, 24.12): masina predata peste zi — ruta celuilalt sofer trebuie finalizata intai (altfel km si orele lui ies gresit). Nu blocheaza.
  const infoRuta = el('div', { class: 'sofer-info-masina sofer-info-ruta' }, ['']);
  let infoRutaNr = 0;
  async function arataInfoRuta() {
    const nr = ++infoRutaNr, car = masinaDupaId(masina.sel.value);
    infoRuta.style.display = 'none';
    if (!car) return;
    try {
      const sb = await getSupabase();
      const { data } = await sb.from('route_sessions').select('driver1,session_date,created_at').eq('vehicle_plate', car.numar).eq('status', 'activa')
        .neq('driver1', stare.driver?.name || '').order('created_at', { ascending: false }).limit(1);
      const s = data && data[0];
      if (nr !== infoRutaNr || !s) return;
      const d = new Date(s.created_at), ora = d.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' }), azi = d.toDateString() === new Date().toDateString();
      infoRuta.textContent = `⚠️ ${car.numar} are o rută nefinalizată: ${s.driver1}, pornită ${azi ? 'azi' : String(s.session_date).split('-').reverse().join('.')} la ${ora}. Roagă-l să apese „Finalizează ruta” cu km de la bord. Poți continua.`;
      infoRuta.style.display = '';
    } catch (e) { /* fara semnal: fara mesaj */ }
  }
  masina.sel.addEventListener('change', arataInfoRuta);
  arataInfoRuta();

  const zona = el('input', { class: 'field-input', type: 'text', placeholder: 'ex. HUNEDOARA, DEVA', list: 'sofer-zone', autocapitalize: 'characters' });
  zona.value = z.zona || '';
  const zone = el('datalist', { id: 'sofer-zone' }, liste.zone.map((n) => el('option', { value: n })));

  const ordine = el('select', { class: 'field-input' });
  const optOrd = optiuniOrdine();
  if (!optOrd.some((o) => o.v === z.ordine)) optOrd.push({ v: z.ordine, t: `🕐 Cu istoric: W${Number(z.ordine) % 100}` });
  optOrd.forEach((o) => ordine.appendChild(el('option', { value: o.v }, [o.t])));
  ordine.value = z.ordine;

  const eroare = el('div', { class: 'field-error sofer-eroare' }, ['']);
  function aduna(cuRuta) {
    const car = masinaDupaId(masina.sel.value);
    if (!car) { eroare.textContent = 'Alege mașina.'; masina.sel.focus(); return; }
    if (!kmValid(km.input.value)) { eroare.textContent = 'Completează km de la bord (doar cifre).'; km.input.focus(); return; }
    eroare.textContent = '';
    gata({
      zi: aziIso(), coleg: z.coleg, carId: car.id, km: parseInt(km.input.value, 10),
      trasee: trasee.valori(), zile: zile.valori(), zona: zona.value.trim().toUpperCase(), ordine: ordine.value, ruta: cuRuta,
    });
  }

  // s49: „Azi la depozit” (in locul lui „Fără rută azi”) — fara masina si km; prezenta cu GPS la depozit
  async function laDepozit() {
    eroare.textContent = '';
    const r = await marcheazaSosirea(liste, z.coleg);
    if (!r) return;
    gata({
      zi: aziIso(), coleg: z.coleg, carId: null, km: '', trasee: [], zile: zile.valori(), zona: '', ordine: ordine.value, ruta: false,
      depozit: true, depozitId: r.depozit.id, depozitNume: r.depozit.nume,
    });
  }

  const camp = (t, nod, nota) => el('div', { class: 'field' }, [el('label', { class: 'field-label' }, [t]), nod, nota ? el('div', { class: 'sofer-nota' }, [nota]) : null]);
  const card = sectionCard(`Ziua de azi · ${dataScurta()}`, [
    nota ? el('div', { style: 'background:rgba(46,139,60,.18);border:1px solid #2E8B3C;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-weight:600;line-height:1.45' }, [nota]) : null,
    echipa,
    masina.nod,
    infoRuta,
    km.nod,
    camp('Traseu', el('div', {}, [trasee.nod, infoMasina]), 'Poți bifa mai multe. Nimic bifat = toate traseele. Rută liberă = toți clienții, cei mai apropiați sus.'),
    camp('Ziua', zile.nod, 'Poți bifa mai multe zile (rută complementară).'),
    camp('Zona', el('div', {}, [zona, zone])),
    camp('Ordinea rutei', ordine),
    eroare,
    primaryButton('🗺️ Generează ruta', () => aduna(true)),
    el('div', { style: 'height:10px' }),
    z.ruta ? null : outlineButton('🏭 Azi la depozit (fără mașină)', () => laDepozit()),
    inapoi ? null : el('div', { style: 'height:10px' }),
    inapoi ? null : el('button', { class: 'btn btn-text btn-block', onclick: () => altSofer() }, ['← Nu sunt eu (alege alt șofer)']),
  ]);
  // s62 (cerut de Ovidiu, 26.11): sus logo-ul in stanga (apasat = datele firmei / depozitului) si cardul cu cel logat in dreapta (= Contul meu)
  const sus = inapoi ? [] : [
    el('div', { class: 'sofer-antet' }, [
      el('button', { class: 'sofer-logo-btn', title: 'Datele firmei și ale depozitului', onclick: () => fereastraFirma(stare.depot) }, [
        el('img', { src: 'assets/logo/euro_ecologic_logo.png', alt: 'Euro Ecologic' }),
        el('div', { class: 'sofer-antet-ver' }, [`Șofer EE ${SOFER_VERSION} · PV ${PV_VERSION}`]),
      ]),
      cardCont(),
    ]),
  ];
  const jos = inapoi ? [] : [el('div', { class: 'app-semn-autor' }, ['Euro Ecologic · realizat de A. Ovidiu · 2026'])];
  screen.appendChild(el('div', { class: 'screen-scroll scroll-cu-subsol' }, [el('div', {}, [...sus, card]), ...jos]));   // textul jos de tot
  if (cereColeg) setTimeout(async () => { z.coleg = await alegeColeg(liste.colegi, z.coleg, true); arataEchipa(); }, 250);
  return screen;
}

function valoriDePornire() {
  const u = citeste(KEY_ULTIMA) || {};
  const azi = ZI_DIN_DATA[new Date().getDay()];
  return {
    coleg: '', carId: masinaDupaId(u.carId) ? u.carId : null, km: '',
    trasee: Array.isArray(u.trasee) ? u.trasee : [], zile: [azi], zona: u.zona || '', ordine: 'depot', ruta: false,
  };
}

// `faraInceput`: masina schimbata pe drum — inceputul zilei ramane cu masina si km de dimineata
function salveazaZiua(z, { faraInceput } = {}) {
  const nume = stare.driver?.name || '';
  // ora la care s-a deschis ziua prima data; corecturile de peste zi nu o schimba
  // s34: se cauta in toate cele trei locuri o zi cu aceeasi data si acelasi sofer (inainte, o zi veche din KEY_ZI o ascundea pe cea din KEY_START)
  const vechi = [stare.zi, citeste(KEY_ZI), citeste(KEY_START)].find((v) => v && v.zi === z.zi && v.sofer === nume && v.oraStart);
  const oraStart = (vechi && vechi.oraStart) || new Date().toISOString();
  z = { ...z, sofer: nume, oraStart }; // ziua e a soferului care a deschis-o
  stare.zi = z;
  stare.car = masinaDupaId(z.carId);
  scrie(KEY_ZI, z);
  scrie(KEY_START, { zi: z.zi, sofer: nume, oraStart });
  if (z.carId) scrie(KEY_ULTIMA, { carId: z.carId, trasee: z.trasee, zona: z.zona });
  if (!faraInceput && !z.depozit) noteazaInceput(z); // s49: ziua la depozit merge in prezenta_depozit, nu in inceput_zi
}

// Inceputul zilei -> GestiuneEE (tabelul inceput_zi, un rand pe zi si sofer), si pentru „Fără rută azi”.
// Fara semnal ramane in memoria telefonului si pleaca la urmatoarea incercare.
function noteazaInceput(z) {
  const car = masinaDupaId(z.carId);
  scrie(KEY_INCEPUT, {
    zi: z.zi, sofer1: z.sofer, sofer2: z.coleg || null,
    masina_marca: car?.marca || null, masina_numar: car?.numar || null, km_start: z.km,
    trasee: (z.trasee || []).join('+') || null, zile: (z.zile || []).join('+') || null, zona: z.zona || null,
    cu_ruta: !!z.ruta, ora_start: z.oraStart, updated_at: new Date().toISOString(),
  });
  trimiteInceput();
}
let inceputInLucru = false;
async function trimiteInceput() {
  const r = citeste(KEY_INCEPUT);
  if (!r || !r.sofer1 || inceputInLucru) return;
  inceputInLucru = true;
  let dinNou = false;
  try {
    const sb = await getSupabase();
    // s34: ora de inceput din baza nu se muta mai tarziu (ziua deschisa din nou pe alt telefon / calculator)
    let rr = r;
    try {
      const { data: ex } = await sb.from('inceput_zi').select('ora_start').eq('zi', r.zi).eq('sofer1', r.sofer1).maybeSingle();
      if (ex && ex.ora_start && (!r.ora_start || new Date(ex.ora_start) < new Date(r.ora_start))) rr = { ...r, ora_start: ex.ora_start };
    } catch (e) { /* daca nu se poate citi, se trimite ca inainte */ }
    const { error } = await sb.from('inceput_zi').upsert(rr, { onConflict: 'zi,sofer1' });
    if (error) throw error;
    if (JSON.stringify(citeste(KEY_INCEPUT)) === JSON.stringify(r)) localStorage.removeItem(KEY_INCEPUT);
    else dinNou = true; // s-a schimbat intre timp
  } catch (e) { console.warn('Șofer EE: începutul zilei nu a plecat încă', e); }
  inceputInLucru = false;
  if (dinNou) trimiteInceput();
}

// Dimineata: „Alege un coleg” peste pagina „Ziua de azi”
// s54 (cerut de Ovidiu, 19.10): telefon stricat / pierdut la prânz — același șofer 1 intră pe alt telefon în aceeași zi.
// Dacă are o rută pornită azi (route_sessions activă, driver1 = el), „Ziua de azi” vine completată din ea: colegul, mașina,
// km de dimineață (blocați — altfel totalul de km al zilei ar ieși greșit), traseul, ziua, zona, ordinea. „Generează ruta”
// continuă aceeași rută (aplicația de rute o găsește după șofer 1 + zi), cu vizitele deja făcute.
async function rutaPornitaAzi() {
  try {
    const sb = await getSupabase();
    const ziRuta = new Date().toISOString().slice(0, 10);   // aceeași zi ca în aplicația de rute (findOrCreateSession)
    const { data, error } = await sb.from('route_sessions').select('*')
      .eq('session_date', ziRuta).eq('driver1', stare.driver?.name || '').eq('status', 'activa')
      .order('created_at', { ascending: false }).limit(1);
    if (error || !data || !data[0]) return null;
    const s = data[0];
    const car = stare.cars.find((c) => c.numar === s.vehicle_plate);
    const lista = (v) => String(v || '').split('+').map((x) => x.trim()).filter((x) => x && x !== 'TOATE');
    const zile = lista(s.last_ziua);
    const ora = s.created_at ? new Date(s.created_at).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' }) : '';
    return {
      initial: {
        coleg: s.driver2 || '', carId: car ? car.id : null, km: s.km_start ?? '', kmBlocat: s.km_start != null && !!car,
        trasee: lista(s.last_masina), zile: zile.length ? zile : [ZI_DIN_DATA[new Date().getDay()]],
        zona: s.zona || '', ordine: s.last_sort_mode ?? 'depot', ruta: false,
      },
      nota: `🔁 Ai o rută pornită azi la ${ora}${s.vehicle_plate ? ' cu ' + s.vehicle_plate : ''}${s.driver2 ? ' (coleg: ' + s.driver2 + ')' : ''}. ` +
        'Datele sunt completate de pe ea — apasă „Generează ruta” și continui pe aceeași rută, cu vizitele deja făcute.',
    };
  } catch (e) { return null; }
}
async function deschideZiua() {
  const liste = await incarcaListe();
  const cont = await rutaPornitaAzi();
  const z = await new Promise((resolve) => {
    replaceRoot(() => construiesteZiua({ initial: cont ? cont.initial : valoriDePornire(), liste, gata: resolve, cereColeg: !cont, nota: cont ? cont.nota : null }));
  });
  salveazaZiua(z);
  if (z.ruta) inchideLaRuta([stare.driver.name, z.coleg]);
}

// Din aplicatie: aceeasi pagina, cu valorile de azi (creionul din ruta, numele din bara, „Generează ruta”)
let editareDeschisa = false;
async function editeazaZiua() {
  if (editareDeschisa) return;
  editareDeschisa = true;
  try {
    const liste = await incarcaListe();
    const z = await pushScreen(({ pop }) => construiesteZiua({ initial: stare.zi, liste, gata: (v) => pop(v), inapoi: () => pop(null) }));
    if (!z) return;
    salveazaZiua(z);
    if (z.ruta) inchideLaRuta([stare.driver.name, z.coleg]);
    ui?.peZiNoua();
  } finally { editareDeschisa = false; }
}

// Masina din bara de sus. Inainte de ruta: schimbare simpla. Cu ruta pornita: stricata / aleasa gresit.
async function schimbaMasina() {
  if (!stare.cars.length || !stare.zi) return;
  const z = stare.zi;
  let fel = 'simplu';
  if (z.ruta) {
    const lista = el('div', { class: 'sofer-colegi' });
    let inchide = null;
    const alege = (v) => () => inchide?.(v);
    lista.appendChild(el('button', { class: 'sofer-coleg', onclick: alege('stricat') }, ['🛠️ Mașina s-a stricat / trec pe rezervă']));
    lista.appendChild(el('button', { class: 'sofer-coleg', onclick: alege('gresit') }, ['✏️ Am ales greșit mașina']));
    const p = openModal({ title: 'Schimbi mașina?', bodyNode: lista, actions: [{ label: 'Renunță', value: null }] });
    inchide = document.body.lastElementChild.__close; // fereastra tocmai deschisa
    fel = await p;
    if (!fel) return;
  }

  if (fel === 'stricat') {
    const kmFinal = campNumar(`Km final — ${stare.car ? eticheta(stare.car) : 'mașina veche'} *`, '');
    const noua = campMasina('Mașina nouă *', null, stare.car?.id);
    const kmStart = campNumar('Km bord mașina nouă *', '');
    const r = await fereastraCuCampuri({
      title: 'Trec pe altă mașină', noduri: [kmFinal.nod, noua.nod, kmStart.nod], okLabel: 'Schimbă',
      valori: () => {
        const car = masinaDupaId(noua.sel.value);
        if (!kmValid(kmFinal.input.value)) return 'Completează km final al mașinii vechi.';
        if (parseInt(kmFinal.input.value, 10) < Number(z.km)) return `Km final e mai mic decât km de pornire (${z.km}).`;
        if (!car) return 'Alege mașina nouă.';
        if (!kmValid(kmStart.input.value)) return 'Completează km de la bordul mașinii noi.';
        return { car, kmFinal: parseInt(kmFinal.input.value, 10), kmStart: parseInt(kmStart.input.value, 10) };
      },
    });
    if (!r) return;
    const rez = await ui?.schimbaMasinaPeRuta({ kmFinal: r.kmFinal, brand: r.car.marca, plate: r.car.numar, kmStart: r.kmStart });
    if (!rez?.ok) {
      await openModal({
        title: 'Mașina nu a fost schimbată',
        bodyNode: el('div', { class: 'modal-message' }, [rez?.mesaj || 'Deschide întâi fila Rută, apoi încearcă din nou.']),
        actions: [{ label: 'OK', value: true, primary: true }],
      });
      return;
    }
    salveazaZiua({ ...z, carId: r.car.id, km: r.kmStart }, { faraInceput: true });
    ui?.peMasinaNoua();
    return;
  }

  const masina = campMasina('Mașina *', z.carId);
  const km = campNumar('Km bord *', z.km);
  const r = await fereastraCuCampuri({
    title: fel === 'gresit' ? 'Corectează mașina' : 'Cu ce mașină ești?', noduri: [masina.nod, km.nod], okLabel: 'Salvează',
    valori: () => {
      const car = masinaDupaId(masina.sel.value);
      if (!car) return 'Alege mașina.';
      if (!kmValid(km.input.value)) return 'Completează km de la bord.';
      return { car, km: parseInt(km.input.value, 10) };
    },
  });
  if (!r) return;
  salveazaZiua({ ...z, carId: r.car.id, km: r.km });
  ui?.peZiNoua(false);
}

function ecranSetari() {
  return pushScreen(({ pop }) => {
    const screen = el('div', { class: 'screen' });
    screen.appendChild(el('div', { class: 'topbar' }, [
      el('button', { class: 'icon-btn', onclick: () => pop(undefined) }, ['←']),
      el('div', { class: 'topbar-title' }, ['Setări']),
      el('div', { class: 'topbar-spacer' }),
    ]));
    const card = sectionCard('Șofer EE', [
      el('div', { class: 'sofer-setari' }, [
        el('div', { class: 'sofer-info' }, [`Versiune: Șofer EE ${SOFER_VERSION} · PV ${PV_VERSION}`]),
        el('div', { class: 'sofer-info' }, [`Depozit: ${stare.depot?.name || '-'}`]),
        outlineButton('📅 Ziua de azi (coleg, traseu, zonă)', () => { pop(undefined); editeazaZiua(); }),
        outlineButton('🚚 Schimbă mașina', () => { pop(undefined); schimbaMasina(); }),
        outlineButton('⟳ Forțează actualizarea', () => forceUpdateApp()),
        outlineButton('👤 Contul meu (date, poză, semnătură, legitimație)', () => contulMeu()),   // s62
      ]),
    ]);
    screen.appendChild(el('div', { class: 'screen-scroll' }, [card]));
    return screen;
  });
}

// ---------- s61 (cerut de Ovidiu, 26.11): „Semnătura mea” — soferul isi vede semnatura si o poate reface ----------
// Din „Ziua de azi” (sub „Nu sunt eu”) si din Setari (⚙). Semnatura veche ramane pana cand soferul semneaza si confirma
// cu Da (cu internet). PV-urile deja facute nu se schimba; cele noi iau semnatura noua (DriverRepo local, prin syncMasterData).
function semnaturaMea() {
  return pushScreen(({ pop }) => {
    const screen = el('div', { class: 'screen' });
    screen.appendChild(el('div', { class: 'topbar' }, [
      el('button', { class: 'icon-btn', onclick: () => pop(undefined) }, ['←']),
      el('div', { class: 'topbar-title' }, ['Semnătura mea']),
      el('div', { class: 'topbar-spacer' }),
    ]));
    const cutie = el('div', { style: 'background:#fff;border:1px solid var(--line, #d6dde8);border-radius:10px;min-height:120px;display:flex;align-items:center;justify-content:center;padding:10px;margin-bottom:12px' }, ['Se încarcă…']);
    const arata = (url) => {
      cutie.innerHTML = '';
      cutie.appendChild(url ? el('img', { src: url, alt: 'semnatura', style: 'max-width:100%;max-height:160px' })
        : el('div', { style: 'color:var(--ink-soft)' }, ['Nu ai încă semnătură salvată.']));
    };
    (async () => {
      let url = '';
      try { url = (await DriverRepo.getAll()).find((d) => d.signatureDataUrl)?.signatureDataUrl || ''; } catch (e) {}
      if (!url) { try { url = (await getCurrentProfile())?.signature_url || ''; } catch (e) {} }
      arata(url);
    })();
    const btn = primaryButton('✍️ Refă semnătura', async () => {
      const blob = await captureSignature({ title: 'Semnătura ta' });
      if (!blob) return;
      if (!(await confirmDialog({ title: 'Semnătura nouă', message: 'Înlocuiești semnătura veche? Pe PV-urile de acum înainte va apărea semnătura nouă (cele deja făcute rămân cum sunt).', okLabel: 'Da', cancelLabel: 'Nu' }))) return;
      btn.disabled = true; btn.textContent = 'Se salvează...';
      try {
        if (!navigator.onLine) throw new Error('Ai nevoie de internet ca să-ți schimbi semnătura. A rămas cea veche.');
        const dataUrl = await blobToDataUrl(blob);
        const prof = await saveOwnSignature(dataUrl);
        try { await syncMasterData(prof || await getCurrentProfile()); } catch (e) {}
        arata(dataUrl);
        showToast('Semnătura salvată.');
      } catch (e) {
        showToast(/internet|fetch|network/i.test(e.message) ? 'Ai nevoie de internet ca să-ți schimbi semnătura. A rămas cea veche.' : 'Nu am putut salva semnătura: ' + e.message, { danger: true });
      }
      btn.disabled = false; btn.textContent = '✍️ Refă semnătura';
    });
    const card = sectionCard('Semnătura de acum', [
      el('div', { class: 'sofer-nota', style: 'margin-bottom:10px' }, ['Asta apare pe PV-uri și pe cereri. O schimbi doar dacă apeși „Refă semnătura”, semnezi și confirmi cu Da.']),
      cutie,
      btn,
    ]);
    screen.appendChild(el('div', { class: 'screen-scroll' }, [card]));
    return screen;
  });
}

// ---------- s62 (cerut de Ovidiu, 26.11): Contul meu · Legitimatia de lucru · datele firmei la logo ----------
const LEGIT_URL = 'https://aovidiu81.github.io/gestiune-ee/legitimatie.html?c=';
const LOGO = 'assets/logo/euro_ecologic_logo.png';
const dataRo = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };
function vechime(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); if (!m) return '';
  const d = new Date(+m[1], +m[2] - 1, +m[3]), a = new Date();
  let luni = (a.getFullYear() - d.getFullYear()) * 12 + a.getMonth() - d.getMonth(); if (a.getDate() < d.getDate()) luni--;
  if (luni < 0) return '';
  const ani = Math.floor(luni / 12), r = luni % 12;
  return [ani ? ani + (ani === 1 ? ' an' : ' ani') : '', r ? r + (r === 1 ? ' lună' : ' luni') : ''].filter(Boolean).join(' și ') || 'sub o lună';
}
const escH = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function cardCont() {
  const d = stare.driver || {};
  const poza = d.fotoUrl ? el('img', { class: 'sofer-cont-poza', src: d.fotoUrl, alt: '' }) : el('div', { class: 'sofer-cont-poza gol' }, ['👤']);
  return el('button', { class: 'sofer-cont-card', title: 'Contul meu', onclick: () => contulMeu() }, [
    poza,
    el('div', { class: 'sofer-cont-text' }, [
      el('div', { class: 'sofer-cont-nume' }, [d.name || 'Contul meu']),
      el('div', { class: 'sofer-cont-functie' }, [d.functia || 'Euro Ecologic']),
    ]),
  ]);
}

// poza din camera (selfie): taiata 3:4 pe mijloc, micsorata la 300×400, JPEG — cam 30 KB
function alegePoza() {
  return new Promise((resolve) => {
    const inp = el('input', { type: 'file', accept: 'image/*', capture: 'user', style: 'display:none' });
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0]; inp.remove(); if (!f) return resolve(null);
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => {
        const W = 300, H = 400, r = W / H; let sw = img.width, sh = img.height;
        if (sw / sh > r) sw = sh * r; else sh = sw / r;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        c.getContext('2d').drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, W, H);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
    document.body.appendChild(inp); inp.click();
  });
}

function contulMeu() {
  return pushScreen(({ pop }) => {
    const screen = el('div', { class: 'screen' });
    screen.appendChild(el('div', { class: 'topbar' }, [
      el('button', { class: 'icon-btn', onclick: () => pop(undefined) }, ['←']),
      el('div', { class: 'topbar-title' }, ['Contul meu']),
      el('div', { class: 'topbar-spacer' }),
    ]));
    const corp = el('div', {});
    const deseneaza = () => {
      const d = stare.driver || {};
      const rand = (t, v) => el('div', { class: 'sofer-cont-rand' }, [el('span', {}, [t]), el('b', {}, [v || '-'])]);
      const pozaBox = el('div', { class: 'sofer-cont-pozamare' }, [d.fotoUrl ? el('img', { src: d.fotoUrl, alt: '' }) : el('img', { src: LOGO, alt: '', class: 'logo' })]);
      const salveazaPoza = async (dataUrl) => {
        try {
          if (!navigator.onLine) throw new Error('internet');
          const prof = await saveOwnPhoto(dataUrl);
          try { await syncMasterData(prof || await getCurrentProfile()); } catch (e) {}
          await incarcaLocal(); deseneaza();
          showToast(dataUrl ? 'Poza salvată — apare pe legitimație.' : 'Poza ștearsă — pe legitimație apare logo-ul.');
        } catch (e) {
          showToast(/internet|fetch|network/i.test(e.message) ? 'Ai nevoie de internet ca să salvezi poza.' : 'Nu am putut salva poza: ' + e.message, { danger: true });
        }
      };
      corp.innerHTML = '';
      corp.appendChild(sectionCard('Date angajat', [
        rand('Nume', d.name), rand('Funcție', d.functia), rand('Depozit', stare.depot?.name),
        rand('Nr. contract de muncă', d.nrContract), rand('Data angajării', dataRo(d.dataAngajare)), rand('Vechime', vechime(d.dataAngajare)),
        el('div', { class: 'sofer-nota', style: 'margin-top:8px' }, ['Datele le schimbă administratorul din GestiuneEE.']),
      ]));
      corp.appendChild(sectionCard('Poza (opțională)', [
        el('div', { class: 'sofer-cont-pozarand' }, [pozaBox, el('div', { class: 'sofer-nota' }, ['Apare pe legitimația de lucru. Dacă nu ai poză, pe legitimație apare logo-ul Euro Ecologic.'])]),
        outlineButton(d.fotoUrl ? '📷 Schimbă poza' : '📷 Fă-ți o poză (selfie)', async () => { const u = await alegePoza(); if (u) salveazaPoza(u); }),
        d.fotoUrl ? el('div', { style: 'height:8px' }) : null,
        d.fotoUrl ? outlineButton('🗑 Șterge poza', async () => {
          if (await confirmDialog({ title: 'Ștergi poza?', message: 'Pe legitimație va apărea logo-ul Euro Ecologic.', okLabel: 'Șterge', cancelLabel: 'Nu' })) salveazaPoza('');
        }) : null,
      ]));
      corp.appendChild(sectionCard('Semnătura', [
        d.signatureDataUrl ? el('div', { class: 'sofer-cont-semn' }, [el('img', { src: d.signatureDataUrl, alt: 'semnatura' })]) : el('div', { class: 'sofer-nota' }, ['Nu ai semnătură salvată.']),
        outlineButton('✍️ Vezi / refă semnătura', async () => { await semnaturaMea(); await incarcaLocal(); deseneaza(); }),
      ]));
      // s75 (cerut de Ovidiu, 06.12): cererile direct din Contul meu — nu mai trebuie rută / mașină
      corp.appendChild(sectionCard('Cereri', [
        el('div', { class: 'sofer-nota', style: 'margin-bottom:10px' }, [
          'Cererea se completează singură cu datele tale de mai sus și cu semnătura ta. După ce o generezi, ajunge la birou (GestiuneEE) — fără semnal, pleacă singură mai târziu.',
        ]),
        d.signatureDataUrl ? null : el('div', { class: 'warning-box', style: 'margin-bottom:10px' }, ['Fă-ți întâi semnătura (mai sus) — fără ea, cererea iese nesemnată.']),
        tile({ label: 'CERERI / DOCUMENTE', sub: 'Concediu, învoire, demisie, cererile mele', icon: '📁', accent: '#2D4D7A', badge: '#EEF3FA',
          onClick: () => openCereriMenu({ driver: d, depot: stare.depot }) }),
      ]));
      corp.appendChild(primaryButton('🪪 Legitimația mea', () => legitimatia()));
      corp.appendChild(el('div', { style: 'height:12px' }));
      corp.appendChild(outlineButton('Deconectare', async () => {
        if (!(await confirmDialog({ title: 'Deconectare', message: 'Ieși din cont pe acest telefon?', okLabel: 'Deconectează-mă', cancelLabel: 'Nu' }))) return;
        await signOut(); location.reload();
      }));
    };
    deseneaza();
    screen.appendChild(el('div', { class: 'screen-scroll' }, [corp]));
    return screen;
  });
}

// v10.44 (cerut de Ovidiu, 27.11): SSM / PSI / Medicina muncii — doar informativ, într-o fereastră la atingere (caietele semnate sunt în mașină)
function instrStare(iso, luni){
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); if(!m) return null;
  // v10.45 (cerut de Ovidiu, 27.11): instruirile periodice se fac în IANUARIE și IUNIE — o instruire (sau cea de la angajare)
  // e valabilă până la sfârșitul următoarei luni de instruire: ian.–mai → 30 iunie același an; iun.–dec. → 31 ianuarie anul următor
  let d = new Date(+m[1], +m[2] - 1, +m[3]);
  if(luni === "per"){ const l = +m[2], an = +m[1]; d = l < 6 ? new Date(an, 5, 30) : new Date(an + 1, 0, 31); }
  else if(luni) d.setMonth(d.getMonth() + luni);
  const azi = new Date(); azi.setHours(0, 0, 0, 0); const z = Math.round((d - azi) / 864e5);
  const ro = x => String(x.getDate()).padStart(2, "0") + "." + String(x.getMonth() + 1).padStart(2, "0") + "." + x.getFullYear();
  return { de: m[3] + "." + m[2] + "." + m[1], pana: ro(d), t: z < 0 ? "✕ EXPIRAT" : z <= 30 ? "⚠ EXPIRĂ ÎN " + z + (z === 1 ? " ZI" : " ZILE") : "✓ LA ZI",
    c: z < 0 ? "#c81e1e" : z <= 30 ? "#c2410c" : "#1e8a36" };
}
function instrPop(ssm, psi, med){
  const rand = (ic, titlu, s, txt) => `<div class="ip-t">
    <div class="ip-ic">${ic}</div><div class="ip-ti">${titlu}</div>
    <div class="ip-tx">${s ? txt(s) : "Nicio dată trecută"}</div>
    <div class="ip-st" style="border-color:${s ? s.c : "#9aa3b5"};color:${s ? s.c : "#7a8396"}">${s ? s.t : "—"}</div></div>`;
  const a = instrStare(ssm, "per"), b = instrStare(psi, "per"), c = instrStare(med, 0);
  const ins = s => `Ultima instruire: <b>${s.de}</b><br>valabilă până la <b>${s.pana}</b><br>(următoarea instruire)`;
  let el = document.getElementById("instr-pop"); if(el) el.remove();
  el = document.createElement("div"); el.id = "instr-pop";
  el.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(10,15,30,.6);display:flex;align-items:center;justify-content:center;overflow:hidden;font-family:Arial,Helvetica,sans-serif";
  // v10.46 (cerut de Ovidiu, 27.11): fereastra e culcată (landscape) ca legitimația — pe telefon ținut vertical se rotește singură 90°
  el.innerHTML = `<style>#instr-pop .ip-b{background:#fff;border-radius:18px;width:calc(100vw - 28px);max-width:860px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.45);flex-shrink:0}
    @media (orientation:portrait){#instr-pop .ip-b{transform:rotate(90deg);width:calc(100dvh - 28px);max-height:calc(100vw - 24px);overflow:auto}}
    #instr-pop .ip-h{background:#17275A;color:#fff;padding:12px 18px;display:flex;align-items:center;justify-content:space-between;font-weight:800;font-size:18px}
    #instr-pop .ip-g{display:grid;grid-template-columns:repeat(3,1fr)}
    #instr-pop .ip-t{padding:14px 14px 16px;border-right:1px solid #e6ebf3;display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px}#instr-pop .ip-t:last-child{border-right:0}
    #instr-pop .ip-ic{width:46px;height:46px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:24px;background:#eef6f0}
    #instr-pop .ip-ti{font-weight:800;font-size:15px;color:#17275A;line-height:1.2}#instr-pop .ip-tx{font-size:13px;color:#4b5874;line-height:1.35;flex:1}
    #instr-pop .ip-st{font-weight:800;font-size:12.5px;padding:6px 10px;border-radius:20px;border:2px solid;white-space:nowrap}
    #instr-pop .ip-f{padding:9px 18px;font-size:12px;color:#6b7690;background:#f5f7fb;border-top:1px solid #e6ebf3}</style>
    <div class="ip-b"><div class="ip-h">🛡 Instruiri și medicina muncii<span data-x style="cursor:pointer;font-size:22px;opacity:.85;padding:0 4px">✕</span></div>
    <div class="ip-g">${rand("⛑️", "SSM — securitate și sănătate în muncă", a, ins)}${rand("🧯", "PSI — situații de urgență", b, ins)}${rand("🩺", "Medicina muncii", c, s => `Apt · fișa valabilă până la <b>${s.de}</b>`)}</div>
    <div class="ip-f">Informativ · fișele de instruire semnate sunt în caietele SSM / PSI din mașină</div></div>`;
  el.onclick = e => { if(e.target === el || e.target.closest("[data-x]")) el.remove(); };
  document.body.appendChild(el);
}

document.addEventListener("click", e => { const t = e.target.closest && e.target.closest(".lg-instr"); if(!t) return; e.preventDefault(); e.stopPropagation(); instrPop(t.dataset.ssm || "", t.dataset.psi || "", t.dataset.med || ""); }, true);
function legitimatieHtml(d, dep) {
  const cod = d.legitCod || '';
  let qr = '<div class="lg-faraqr">Codul QR apare după prima sincronizare (cu internet).</div>';
  if (cod && window.qrcode) { try { const q = window.qrcode(0, 'M'); q.addData(LEGIT_URL + cod); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch (e) {} }
  const poza = d.fotoUrl ? `<img class="lg-poza" src="${d.fotoUrl}" alt="">` : `<div class="lg-poza lg-poza-logo"><img src="${LOGO}" alt=""></div>`;
  return `<div class="lg-card">
    <div class="lg-cap"><img src="${LOGO}" alt="Euro Ecologic"><div><div class="lg-titlu">LEGITIMAȚIE DE LUCRU</div><div class="lg-firma">${escH(COMPANY_INFO.name)} · CUI ${escH(COMPANY_INFO.cui)}</div></div>${COMPANY_INFO.address ? `<div class="lg-sediu">Sediu: ${escH(COMPANY_INFO.address)}</div>` : ''}</div>
    <div class="lg-corp">${poza}
      <div class="lg-date"><div class="lg-nume">${escH(d.name || '')}</div><div class="lg-fn">${escH(d.functia || '')}</div>
        <div>Depozit <b>${escH(dep?.name || '')}</b></div><div>Contract nr. <b>${escH(d.nrContract || '-')}</b></div><div>Angajat din <b>${escH(dataRo(d.dataAngajare) || '-')}</b></div>${vechime(d.dataAngajare) ? `<div>Vechime <b>${escH(vechime(d.dataAngajare))}</b></div>` : ''}</div>
      <div class="lg-qr">${qr}<div>Scanează pentru verificare</div><div class="lg-instr" data-ssm="${escH(d.ssm || '')}" data-psi="${escH(d.psi || '')}" data-med="${escH(d.med || '')}">🛡 SSM · PSI · Med. ›</div></div></div>
    <div class="lg-jos">${escH([dep?.address ? 'Punct de lucru: ' + dep.address : '', dep?.representativePhone ? 'Tel. ' + dep.representativePhone : '', dep?.name ? 'Depozit ' + dep.name : ''].filter(Boolean).join(' · ') || COMPANY_INFO.phone || '')}</div>
  </div>`;
}

function legitimatia() {
  return pushScreen(({ pop }) => {
    const screen = el('div', { class: 'screen lg-ecran' });
    screen.appendChild(el('div', { class: 'topbar' }, [
      el('button', { class: 'icon-btn', onclick: () => pop(undefined) }, ['←']),
      el('div', { class: 'topbar-title' }, ['Legitimația mea']),
      el('div', { class: 'topbar-spacer' }),
    ]));
    const box = el('div', { class: 'lg-loc' });
    // s67 (cerut de Ovidiu, 26.11): o singura legitimatie pe om — contul legat (ex. contul de sofer al lui Ovidiu) arata
    // datele fisei principale (nume, functie, contract, QR) + poza; tinuta minte pentru folosirea fara semnal
    const arata = (L) => { const d = { ...(stare.driver || {}) }, dep = { ...(stare.depot || {}) };
      if (L) { Object.assign(d, { name: L.full_name || d.name, functia: L.functie || d.functia, nrContract: L.nr_contract || d.nrContract, dataAngajare: L.data_angajare || d.dataAngajare, fotoUrl: L.foto_url || d.fotoUrl, legitCod: L.legit_cod || d.legitCod, ssm: L.ssm_data || '', psi: L.psi_data || '', med: L.medicina_expira || '' });
        if (L.depozit) Object.assign(dep, { name: L.depozit, address: L.depozit_adresa || dep.address, representativePhone: L.depozit_telefon || dep.representativePhone }); }
      box.innerHTML = legitimatieHtml(d, dep); };
    let L = null; try { L = JSON.parse(localStorage.getItem('ee-sofer-legit') || 'null'); } catch (e) {}
    arata(L);
    (async () => { try { const sb = await getSupabase(); const { data } = await sb.rpc('legitimatia_mea');
      if (data && data[0]) { localStorage.setItem('ee-sofer-legit', JSON.stringify(data[0])); arata(data[0]); } } catch (e) {} })();
    screen.appendChild(el('div', { class: 'lg-plin' }, [el('div', { class: 'lg-rot' }, [box])]));   // s62: pe tot ecranul, culcata
    return screen;
  });
}

// ---------- seriile pe punctul de ruta (s23) ----------
// Aceeasi regula ca in GestiuneEE (anexaNr / anexeLinie): linia de produs = anexa + suplimentarile / reducerile ei
// (2.0, 2.0-S1, 2.0-R1) de pe acelasi contract. Intoarce { "<id anexa>": "ARMAL E-1; MONDO E-2" }.
function linieAnexa(t) {
  const s = String(t == null ? '' : t).trim().toUpperCase().replace(/,/g, '.');
  const m = /(\d+)(?:\.(\d+))?(?:\s*-\s*([SR])\s*(\d+))?\s*$/.exec(s);
  return m ? String(parseInt(m[1], 10)) + '.' + (m[2] == null ? '0' : String(parseInt(m[2], 10))) : null;
}
// s36: bucata fara placuta (serie goala sau scrisa „FARA”) apare „MONDO fără serie”
// s37 (cerut de Ovidiu, 12.10): accesoriile lipite de model — din tipul bucatii (CU LAVOAR INT.) si din accesoriile anexei.
// s56 (lista lui Ovidiu, 25.10, ca GestiuneEE v6.96): LI · LE · DS · DP-Z · DH-J · DPH · AC · RI · BAC → „ARMAL [LI+DS+DP-Z] EE-7285-2”
const ACC_COD = [[/LAVOAR\s*INT/, 'LI'], [/LAVOAR\s*EXT/, 'LE'], [/DOZATOR|SAPUN/, 'DS'], [/PROSOP\s*TIP\s*Z/, 'DP-Z'], [/JUMBO|HARTIE\s*IG/, 'DH-J'],
  [/PROSOP/, 'DPH'], [/AER\s*CONDITIONAT/, 'AC'], [/RADIATOR/, 'RI'], [/B[OA]ILER|APA\s*CALDA/, 'BAC']];
function accCoduri(...texte) {
  const c = [];
  texte.flatMap((x) => String(x || '').split(',')).map((x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim()).filter(Boolean)
    .forEach((t) => { const g = ACC_COD.find(([r]) => r.test(t)); if (g && !c.includes(g[1])) c.push(g[1]); });
  return c.sort((x, y) => ACC_COD.findIndex((g) => g[1] === x) - ACC_COD.findIndex((g) => g[1] === y));
}
const serieText = (x, a) => { const s = /^(FARA|FĂRĂ|FARA SERIE|FĂRĂ SERIE)$/i.test(String(x.serie || '').trim()) ? '' : String(x.serie || '').trim();
  const c = accCoduri(x.tip, a && a.accesorii);
  const m = (x.model || x.tip || '') + (c.length ? ' [' + c.join('+') + ']' : '');
  const sp = x.punct && /^A\d+$/.test(x.punct) && !x.anexa_id ? '[S] ' : '';   // s59 (cerut de Ovidiu, 30.10): toaleta din sponsorizare (seria pe locatia A266, fara anexa)
  return sp + [m.trim(), s || 'fără serie'].filter(Boolean).join(' '); };
export function hartaSerii(serii, anexe) {
  // s31: ca in GestiuneEE v4.98 — locatia = anexa initiala (linie_id) sau aceeasi adresa pe acelasi contract
  const dupaId = {}; anexe.forEach((a) => { dupaId[a.id] = a; });
  const adr = (a) => [a.jud, a.loc, a.sat].map((x) => String(x || '').trim().toLowerCase()).join('|');
  const grup = (a) => {
    const b = (a.linie_id && dupaId[a.linie_id]) || a;
    if ('jud' in b && adr(b) !== '||') return a.contract_id + '#' + adr(b);
    const l = linieAnexa(a.anexa); return l == null ? 'a' + (a.linie_id || a.id) : a.contract_id + '|' + l;
  };
  const peGrup = {}, grupAnexa = {};
  anexe.forEach((a) => { grupAnexa[a.id] = grup(a); });
  serii.forEach((x) => {
    if (x.punct && /-\d+$/.test(x.punct)) return;   // s39: bucata mutata pe o locatie numerotata (A182-02) nu mai e pe punctul simplu A182-MA
    const g = grupAnexa[x.anexa_id] || 'a' + x.anexa_id;
    (peGrup[g] = peGrup[g] || []).push(serieText(x, dupaId[x.anexa_id]));
  });
  const harta = {};
  anexe.forEach((a) => { const l = peGrup[grupAnexa[a.id]]; if (l && l.length) harta[a.id] = l.join('; '); });
  serii.forEach((x) => { if (x.anexa_id && !harta[x.anexa_id]) harta[x.anexa_id] = (peGrup['a' + x.anexa_id] || []).join('; '); });
  // s35: si pe locatia punctului de ruta (serii.punct = A181-05) — ruta arata pe A181-05-MA / -VI doar seriile locatiei
  const peLoc = {};
  serii.forEach((x) => { if (x.punct) (peLoc[x.punct] = peLoc[x.punct] || []).push(serieText(x, dupaId[x.anexa_id])); });
  Object.keys(peLoc).forEach((k) => { harta[k] = peLoc[k].join('; '); });
  return harta;
}

// ---------- s49: „Azi la depozit” — prezenta la depozit (tabelul prezenta_depozit), cerut de Ovidiu 16.10 ----------
// Fara masina si km. Se aleg doar colegii disponibili (nu pe ruta azi, nu deja la depozit). Sosirea si plecarea
// se inregistreaza doar cu telefonul la depozit (GPS fata de depozite.lat/lon, raza depozite.raza_m).
// Fiecare om are randul lui: pleaca oricand, de pe orice telefon. Corecturile le face administratorul in GestiuneEE.
const oraScurta = (t) => { if (!t) return ''; const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const durataOre = (a, b) => { const m = Math.max(0, Math.round((new Date(b || Date.now()) - new Date(a)) / 60000)); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const idServer = (id) => { const n = parseInt(String(id == null ? '' : id).replace('synced-', ''), 10); return Number.isFinite(n) ? n : null; };
async function mesaj(titlu, text) {
  await openModal({ title: titlu, bodyNode: el('div', { class: 'modal-message' }, [text]), actions: [{ label: 'OK', value: true, primary: true }] });
}
// fereastra „Se verifică locația…” cat timp ruleaza `fn`
async function cuAsteptare(text, fn) {
  openModal({ title: '📍 ' + text, bodyNode: el('div', { class: 'modal-message' }, ['Ține telefonul la depozit, câteva secunde.']) });
  const inchide = document.body.lastElementChild.__close;
  try { return await fn(); } finally { inchide?.(undefined); }
}
export function distantaM(a, b) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
function pozitieAcum() {
  return new Promise((res) => {
    if (!navigator.geolocation) { res({ err: 'Telefonul nu poate da locația.' }); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy || 0 }),
      (e) => res({ err: e && e.code === 1
        ? 'Locația e blocată pentru aplicație. Permite locația pentru Șofer EE (Setări telefon → Aplicații → Chrome → Permisiuni → Locație) și încearcă din nou.'
        : 'Nu s-a putut afla locația. Pornește Locația (GPS) din telefon și încearcă din nou.' }),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}
// s51 (16.10): prezenta DOAR de la depozit — raza din GestiuneEE → Depozite (HD: 50 m) + marja preciziei GPS, cel mult 50 m.
// Pentru probe de oriunde: PROBA_LOCATIE = true (locatia se noteaza, dar nu blocheaza).
const PROBA_LOCATIE = false;
// „Ești la depozit?”: { lat, lon, dist } sau { err }. Depozit fara coordonate: doar se noteaza locatia.
export function verificaLaDepozit(p, dep, proba = PROBA_LOCATIE) {
  if (dep.lat == null || dep.lon == null) return { lat: p.lat, lon: p.lon, dist: null };
  const dist = distantaM(p, { lat: Number(dep.lat), lon: Number(dep.lon) });
  if (proba) return { lat: p.lat, lon: p.lon, dist };
  const raza = Number(dep.raza_m) || 50;
  if (dist > raza + Math.min(Number(p.acc) || 0, 50)) {
    const t = dist >= 1000 ? `${(dist / 1000).toFixed(1).replace('.', ',')} km` : `${dist} m`;
    return { err: `Ești la ${t} de depozitul ${dep.nume}. Prezența se face doar de la depozit.` };
  }
  return { lat: p.lat, lon: p.lon, dist };
}
async function laDepozitAcum(dep) {
  const p = await pozitieAcum();
  return p.err ? p : verificaLaDepozit(p, dep);
}

// Cine e azi pe ruta / deja la depozit. Intoarce { depozite, toate, deschise, ocupat: { nume: motiv } }
export function ocupatiAzi(zi, inceput, sesiuni, prezente) {
  const ocupat = {};
  const sesAzi = sesiuni.filter((s) => s.session_date === zi || (s.created_at && sIso(new Date(s.created_at)) === zi));
  inceput.filter((r) => r.cu_ruta).forEach((r) => [r.sofer1, r.sofer2].forEach((n) => {
    if (!n) return;
    const ale = sesAzi.filter((s) => s.driver1 === n || s.driver2 === n);
    if (!ale.length || ale.some((s) => s.status !== 'finalizata')) ocupat[n] = 'pe rută azi';
  }));
  sesAzi.filter((s) => s.status !== 'finalizata').forEach((s) => [s.driver1, s.driver2].forEach((n) => { if (n) ocupat[n] = 'pe rută azi'; }));
  prezente.filter((r) => !r.ora_plecare).forEach((r) => { ocupat[r.angajat] = `la depozit din ${oraScurta(r.ora_sosire)}${r.depozit ? ' · ' + r.depozit : ''}`; });
  return ocupat;
}
async function stareaZilei() {
  const sb = await getSupabase();
  const zi = aziIso();
  const [d, p, iz, rs] = await Promise.all([
    sb.from('depozite').select('id,cod,nume,tip,lat,lon,raza_m').eq('activ', true).order('ordine'),
    sb.from('prezenta_depozit').select('*').eq('zi', zi).order('ora_sosire'),
    sb.from('inceput_zi').select('sofer1,sofer2,cu_ruta').eq('zi', zi),
    sb.from('route_sessions').select('driver1,driver2,status,session_date,created_at').gte('created_at', new Date(Date.now() - 36 * 3600e3).toISOString()),
  ]);
  const err = d.error || p.error || iz.error || rs.error;
  if (err) throw err;
  const toate = p.data || [];
  return { depozite: d.data || [], toate, deschise: toate.filter((r) => !r.ora_plecare), ocupat: ocupatiAzi(zi, iz.data || [], rs.data || [], toate) };
}

// Fereastra „Azi la depozit”: depozitul + bife pe oamenii disponibili -> GPS -> un rand pe fiecare om bifat.
// Intoarce { depozit } sau null (renuntare).
async function marcheazaSosirea(liste, colegImplicit) {
  const eu = stare.driver.name;
  let st;
  try { st = await stareaZilei(); } catch (e) {
    await mesaj('Fără internet', 'Prezența la depozit are nevoie de internet. Încearcă din nou când ai semnal.');
    return null;
  }
  if (!st.depozite.length) { await mesaj('Lipsește depozitul', 'Nu e niciun depozit activ în GestiuneEE.'); return null; }
  const euDeja = st.deschise.find((r) => r.angajat === eu);
  const depImplicit = st.depozite.find((d) => euDeja && d.id === euDeja.depozit_id)
    || st.depozite.find((d) => d.id === idServer(stare.depot?.id)) || st.depozite.find((d) => d.tip === 'principal') || st.depozite[0];
  const sel = el('select', { class: 'field-input' }, st.depozite.map((d) => el('option', { value: String(d.id) }, [`🏭 ${d.nume}`])));
  sel.value = String(depImplicit.id);
  const nume = [eu, ...(liste.colegi || []).filter((n) => n && n !== eu)];
  const alesi = new Set();
  const lista = el('div', { class: 'sofer-colegi' });
  nume.forEach((n) => {
    // eu nu sunt blocat de „pe rută” (am ales acum depozitul), doar daca sunt deja trecut la depozit
    const motiv = n === eu && st.ocupat[n] === 'pe rută azi' ? null : st.ocupat[n];
    const b = el('button', { class: 'sofer-coleg' + (motiv ? ' sofer-coleg-ocupat' : ''), disabled: !!motiv }, [
      `${n === eu ? '🙋' : '👤'} ${n}${n === eu ? ' (eu)' : ''}`,
      motiv ? el('span', { class: 'sofer-coleg-motiv' }, [motiv]) : null,
    ]);
    if (!motiv && (n === eu || n === colegImplicit)) alesi.add(n);
    b.classList.toggle('on', alesi.has(n));
    if (!motiv) b.addEventListener('click', () => { if (alesi.has(n)) alesi.delete(n); else alesi.add(n); b.classList.toggle('on', alesi.has(n)); });
    lista.appendChild(b);
  });
  const eroare = el('div', { class: 'field-error' }, ['']);
  const corp = el('div', {}, [
    el('div', { class: 'field' }, [el('label', { class: 'field-label' }, ['Depozitul']), sel]),
    el('div', { class: 'sofer-nota', style: 'margin:0 0 10px' }, ['Bifează cine e acum la depozit. Cei plecați pe rută sau trecuți deja nu se pot alege. Se verifică locația telefonului.']),
    lista, eroare,
  ]);
  for (;;) {
    const ok = await openModal({ title: '🏭 Azi la depozit', bodyNode: corp, actions: [{ label: 'Renunță', value: false }, { label: 'Înregistrează sosirea', value: true, primary: true }] });
    if (!ok) return null;
    const dep = st.depozite.find((d) => String(d.id) === sel.value);
    if (!alesi.size) {
      if (euDeja) return { depozit: st.depozite.find((d) => d.id === euDeja.depozit_id) || dep };
      eroare.textContent = 'Bifează cel puțin un om.';
      continue;
    }
    const loc = await cuAsteptare('Se verifică locația…', () => laDepozitAcum(dep));
    if (loc.err) { eroare.textContent = loc.err; continue; }
    const acum = new Date().toISOString();
    const randuri = [...alesi].map((n) => ({
      zi: aziIso(), angajat: n, depozit_id: dep.id, depozit: dep.nume, ora_sosire: acum,
      sosire_lat: loc.lat, sosire_lon: loc.lon, sosire_dist_m: loc.dist, marcat_de: eu,
    }));
    try {
      const sb = await getSupabase();
      const { error } = await sb.from('prezenta_depozit').insert(randuri);
      if (error) throw error;
    } catch (e) {
      eroare.textContent = /duplicate|unique/i.test(String(e?.message || e))
        ? 'Unul dintre cei bifați a fost trecut între timp de un coleg. Apasă Renunță și deschide din nou.'
        : 'Nu s-a putut salva (internet?). Încearcă din nou.';
      continue;
    }
    return { depozit: dep };
  }
}

// „Pleacă” pe randul unui om: confirmare + GPS la depozit
async function inregistreazaPlecarea(r, dep) {
  const ok = await openModal({
    title: 'Plecare de la depozit',
    bodyNode: el('div', { class: 'modal-message' }, [`${r.angajat} pleacă acum de la depozit? (sosit la ${oraScurta(r.ora_sosire)})`]),
    actions: [{ label: 'Renunță', value: false }, { label: 'Pleacă', value: true, primary: true }],
  });
  if (!ok) return false;
  const loc = dep ? await cuAsteptare('Se verifică locația…', () => laDepozitAcum(dep)) : { err: 'Depozitul nu mai e în listă.' };
  if (loc.err) { await mesaj('Plecarea nu s-a înregistrat', `${loc.err} Dacă a plecat deja, anunță administratorul — el trece ora în GestiuneEE.`); return false; }
  try {
    const sb = await getSupabase();
    const acum = new Date().toISOString();
    const { error } = await sb.from('prezenta_depozit').update({
      ora_plecare: acum, plecare_lat: loc.lat, plecare_lon: loc.lon, plecare_dist_m: loc.dist, inchis_de: stare.driver.name, updated_at: acum,
    }).eq('id', r.id).is('ora_plecare', null);
    if (error) throw error;
  } catch (e) { await mesaj('Plecarea nu s-a înregistrat', 'Nu s-a putut salva (internet?). Încearcă din nou.'); return false; }
  return true;
}

// Plecare pe ruta („Generează ruta”): se inchide prezenta la depozit a echipei, fara GPS
async function inchideLaRuta(nume) {
  const n = nume.filter(Boolean);
  if (!n.length) return;
  try {
    const sb = await getSupabase();
    const acum = new Date().toISOString();
    await sb.from('prezenta_depozit').update({ ora_plecare: acum, plecare_motiv: 'PE RUTA', inchis_de: stare.driver.name, updated_at: acum })
      .eq('zi', aziIso()).in('angajat', n).is('ora_plecare', null);
  } catch (e) { /* fara semnal: ramane deschisa, o inchide administratorul */ }
}

// ---------- ecranul principal, cu cele 3 file ----------
function ecranFile() {
  replaceRoot(() => {
    const screen = el('div', { class: 'screen sofer-root' });

    const numeBtn = el('button', { class: 'sofer-nume', title: 'Ziua de azi', onclick: () => editeazaZiua() }, ['']);
    const masinaBtn = el('button', { class: 'sofer-masina', onclick: () => schimbaMasina() }, ['']);
    // versiunile, langa rotita: Șofer EE + Ruta (cea din cadru, dupa ce s-a incarcat)
    const verTag = el('div', { class: 'sofer-ver' }, [SOFER_VERSION]);
    // s23: sub versiune si rotita — norisorul (sincronizarea), ce asteapta semnal si numarul de puncte,
    // trimise de aplicatia de rute din cadru (mesajul 'ee-ruta-antet')
    const norTag = el('span', { class: 'sofer-nor' }, ['']);
    const coadaTag = el('span', { class: 'sofer-coada' }, ['']);
    const puncteTag = el('span', { class: 'sofer-puncte' }, ['']);
    const stareRuta = el('div', { class: 'sofer-stare-ruta' }, [norTag, coadaTag, puncteTag]);
    stareRuta.style.display = 'none';
    const top = el('div', { class: 'topbar sofer-top' }, [
      el('div', { class: 'sofer-cine' }, [numeBtn, masinaBtn]),
      el('div', { class: 'sofer-dreapta' }, [
        el('div', { class: 'sofer-dreapta-sus' }, [verTag, el('button', { class: 'icon-btn', title: 'Setări', onclick: () => ecranSetari() }, ['⚙'])]),
        stareRuta,
      ]),
    ]);

    const panouri = el('div', { class: 'sofer-panouri' });
    const file = [
      { k: 'ruta', icon: '🗺️', label: 'Rută' },
      { k: 'comenzi', icon: '📋', label: 'Comenzi' },
      { k: 'pv', icon: '📄', label: 'PV-uri' },
    ];
    const bara = el('div', { class: 'sofer-bara' });
    file.forEach((f) => {
      f.panou = el('div', { class: 'sofer-panou' });
      panouri.appendChild(f.panou);
      f.btn = el('button', { class: 'sofer-fila', onclick: () => arata(f.k) }, [
        el('span', { class: 'sofer-fila-icon' }, [f.icon]),
        el('span', {}, [f.label]),
      ]);
      bara.appendChild(f.btn);
    });
    const panou = (k) => file.find((f) => f.k === k).panou;

    // PV-uri (s18): doar 2 butoane — „Procese verbale” (tipurile de PV + istoricul, pe ecranul lor) si „Cereri / documente”
    function ecranProceseVerbale() {
      return pushScreen(({ pop }) => {
        const scr = el('div', { class: 'screen' });
        scr.appendChild(el('div', { class: 'topbar' }, [
          el('button', { class: 'icon-btn', onclick: () => pop(undefined) }, ['←']),
          el('div', { class: 'topbar-title' }, ['Procese verbale']),
          el('div', { class: 'topbar-spacer' }),
        ]));
        const tiles = el('div', { class: 'sofer-tiles' });
        PROCESS_TYPES.forEach((pt) => {
          tiles.appendChild(tile({
            label: pt.title,
            sub: pt.subtitle,
            icon: PROCESS_ICONS[pt.icon] || '📄',
            accent: pt.accent,
            badge: pt.accent + '1a',
            onClick: () => openProcessVerbalForm({ ...ctx(), processType: pt.type }),
          }));
        });
        const istoric = el('button', { class: 'btn btn-outline btn-block', onclick: () => openHistoryScreen() }, ['📂 Istoric procese verbale']);
        scr.appendChild(el('div', { class: 'screen-scroll' }, [tiles, el('div', { style: 'height:16px' }), istoric]));
        return scr;
      });
    }
    function construiestePv() {
      const p = panou('pv');
      p.innerHTML = '';
      const tiles = el('div', { class: 'sofer-tiles' });
      tiles.appendChild(tile({
        label: 'PROCESE VERBALE',
        sub: 'Amplasare, ridicare, servisare, lipsa acces, vanzare, istoric',
        icon: '📄',
        accent: '#0D5AA7',
        badge: '#E7F1FF',
        onClick: () => ecranProceseVerbale(),
      }));
      tiles.appendChild(tile({
        label: 'CERERI / DOCUMENTE',
        sub: 'Concediu, demisie, invoire',
        icon: '📁',
        accent: '#2D4D7A',
        badge: '#EEF3FA',
        onClick: () => openCereriMenu(ctx()),
      }));
      p.appendChild(el('div', { class: 'screen-scroll' }, [notaCoada, tiles]));
      arataCoada();
    }
    // Documentele facute fara semnal: cate mai asteapta sa plece spre GestiuneEE
    const notaCoada = el('button', { class: 'sofer-coada', style: 'display:none', onclick: async () => { await flushPvQueue(); arataCoada(); } }, ['']);
    async function arataCoada() {
      const n = await pvQueueCount();
      notaCoada.style.display = n ? 'block' : 'none';
      notaCoada.textContent = n === 1 ? '⏳ 1 document așteaptă semnal — se trimite singur. Apasă pentru a încerca acum.' : `⏳ ${n} documente așteaptă semnal — se trimit singure. Apasă pentru a încerca acum.`;
    }

    // Comenzi: se reconstruieste la schimbarea masinii (masina intra in PV)
    let comenzi = null;
    function construiesteComenzi() {
      const p = panou('comenzi');
      p.innerHTML = '';
      comenzi = buildComenziActive({ ...ctx(), embedded: true, onFaraComanda: () => { arata('pv'); ecranProceseVerbale(); }, onStare: stareComenzi });
      comenzi.classList.add('sofer-embedded');
      p.appendChild(comenzi);
    }

    // s43: culoarea filei Comenzi + alerta sonora (doar pentru comenzile de azi)
    function stareComenzi(st) {
      const b = file.find((f) => f.k === 'comenzi').btn;
      b.classList.toggle('fila-alerta', st.nepreluate.length > 0);
      b.classList.toggle('fila-verde', !st.nepreluate.length && st.azi > 0);
      b.classList.toggle('fila-portocaliu', !st.azi && st.sapt > 0);
      alertaComenzi(st.nepreluate);
    }

    // Rută: cu ruta generata -> cadrul aplicatiei de rute, tinut viu (ruta pornita nu se pierde la
    // schimbarea filei) si alimentat cu datele din „Ziua de azi”; fara ruta -> buton de generare.
    let cadru = null;
    let cadruGata = false;
    function dateRuta() {
      const z = stare.zi;
      return {
        driver1: stare.driver.name, driver2: z.coleg || '', brand: stare.car?.marca || '', plate: stare.car?.numar || '',
        km: z.km, zile: z.zile, trasee: z.trasee, zona: z.zona, ordine: z.ordine,
      };
    }
    function trimiteLaRuta() {
      if (!cadru || !cadruGata) return;
      try { cadru.contentWindow.eeSoferAplica(dateRuta()); } catch (e) { console.warn('Șofer EE: ruta nu a primit datele', e); }
      trimiteSerii();
    }
    // s23: seriile „la client” (model + serie), pe linia de produs a anexei — aplicatia de rute nu e logata,
    // deci le citim aici si i le dam. Cheia = id-ul anexei (punctul de ruta are client_key A<id> / A<id>-LU).
    let seriiInLucru = false;
    async function trimiteSerii() {
      if (!cadru || !cadruGata || seriiInLucru) return;
      seriiInLucru = true;
      try {
        const sb = await getSupabase();
        const [s, a] = await Promise.all([
          sb.from('serii').select('anexa_id,produs,tip,model,serie,punct').eq('stare', 'LA CLIENT').order('id'),
          sb.rpc('anexe_pentru_sofer'),   // s84: doar campurile pentru serii, fara pret (inainte: citea direct tabelul anexe)
        ]);
        if (s.error || a.error) return;
        const harta = hartaSerii(s.data || [], a.data || []);
        if (cadru && cadruGata) cadru.contentWindow.eeSoferSerii?.(harta);
      } catch (e) { /* fara semnal: ruta ramane cu seriile de data trecuta */ }
      finally { seriiInLucru = false; }
    }
    function eticheteFila(dep) {
      const b = file.find((f) => f.k === 'ruta').btn;
      b.firstChild.textContent = dep ? '🏭' : '🗺️';
      b.lastChild.textContent = dep ? 'Depozit' : 'Rută';
    }
    // s49: ziua la depozit — cine e azi la depozit, „Pleacă” pe fiecare om
    async function construiesteDepozit(p) {
      p.innerHTML = '';
      const lista = el('div', {}, [el('div', { class: 'sofer-intrebare' }, ['Se încarcă…'])]);
      p.appendChild(el('div', { class: 'screen-scroll' }, [
        sectionCard(`🏭 La depozit · ${stare.zi.depozitNume || ''}`, [
          lista,
          el('div', { style: 'height:12px' }),
          outlineButton('➕ Au mai venit colegi', async () => { const r = await marcheazaSosirea(await incarcaListe(), ''); if (r) construiesteDepozit(p); }),
          el('div', { style: 'height:10px' }),
          primaryButton('🗺️ Plec pe rută (Generează ruta)', () => editeazaZiua()),
          el('div', { style: 'height:6px' }),
          el('button', { class: 'btn btn-text btn-block', onclick: () => construiesteDepozit(p) }, ['↻ Reîncarcă']),
        ]),
      ]));
      let st;
      try { st = await stareaZilei(); } catch (e) {
        lista.innerHTML = '';
        lista.appendChild(el('div', { class: 'sofer-intrebare' }, ['Fără internet — lista nu se poate încărca. Apasă „Reîncarcă” când ai semnal.']));
        return;
      }
      const ale = st.toate.filter((r) => r.depozit_id === stare.zi.depozitId);
      lista.innerHTML = '';
      if (!ale.length) lista.appendChild(el('div', { class: 'sofer-intrebare' }, ['Nimeni nu e trecut azi la acest depozit.']));
      ale.forEach((r) => {
        const txt = r.ora_plecare
          ? `plecat · ${oraScurta(r.ora_sosire)} – ${oraScurta(r.ora_plecare)} (${durataOre(r.ora_sosire, r.ora_plecare)} h)${r.plecare_motiv === 'PE RUTA' ? ' · pe rută' : ''}`
          : `prezent de la ${oraScurta(r.ora_sosire)} (${durataOre(r.ora_sosire)} h)`;
        const dep = st.depozite.find((d) => d.id === r.depozit_id);
        lista.appendChild(el('div', { class: 'sofer-dep-rand' + (r.ora_plecare ? ' plecat' : '') }, [
          el('div', { class: 'sofer-dep-txt' }, [el('div', { class: 'sofer-dep-nume' }, [r.angajat]), el('div', { class: 'sofer-dep-ore' }, [txt])]),
          r.ora_plecare ? null : el('button', { class: 'btn btn-outline sofer-dep-pleaca', onclick: async () => { if (await inregistreazaPlecarea(r, dep)) construiesteDepozit(p); } }, ['Pleacă']),
        ]));
      });
    }
    function construiesteRuta() {
      const p = panou('ruta');
      if (stare.zi.depozit && !stare.zi.ruta) {
        cadru = null; cadruGata = false; stareRuta.style.display = 'none';
        eticheteFila(true);
        construiesteDepozit(p);
        return;
      }
      eticheteFila(false);
      if (stare.zi.ruta) {
        if (cadru) { trimiteLaRuta(); return; }
        p.innerHTML = '';
        cadruGata = false;
        cadru = el('iframe', { class: 'sofer-iframe', src: '../ruta/index.html?sofer=1', allow: 'geolocation; screen-wake-lock; web-share', title: 'Rută' });
        cadru.addEventListener('load', () => {
          cadruGata = true;
          try { const rv = cadru.contentWindow.EE_RUTA_VERSION; if (rv) verTag.textContent = `${SOFER_VERSION} · R${String(rv).replace('v', '')}`; } catch (e) {}
          trimiteLaRuta();
        });
        p.appendChild(cadru);
        return;
      }
      cadru = null;
      cadruGata = false;
      stareRuta.style.display = 'none';
      p.innerHTML = '';
      p.appendChild(el('div', { class: 'screen-scroll' }, [
        sectionCard('Fără rută acum', [
          el('div', { class: 'sofer-intrebare' }, ['Nu ai nicio rută pornită acum. O poți genera oricând de aici.']),
          primaryButton('🗺️ Generează ruta', () => editeazaZiua()),
          el('div', { style: 'height:10px' }),
          outlineButton('🏭 Sunt la depozit', async () => {
            const r = await marcheazaSosirea(await incarcaListe(), stare.zi.coleg);
            if (!r) return;
            salveazaZiua({ ...stare.zi, depozit: true, depozitId: r.depozit.id, depozitNume: r.depozit.nume }, { faraInceput: true });
            afiseazaSus(); construiesteRuta();
          }),
        ]),
      ]));
    }

    let curenta = null;
    function arata(k) {
      file.forEach((f) => {
        f.panou.classList.toggle('on', f.k === k);
        f.btn.classList.toggle('on', f.k === k);
      });
      if (k === 'comenzi' && curenta && curenta !== 'comenzi') comenzi?.reload?.();
      if (k === 'pv') arataCoada();
      if (k === 'ruta' && curenta && curenta !== 'ruta') trimiteSerii();
      curenta = k;
      scrie(KEY_FILA, k);
    }

    function afiseazaSus() {
      numeBtn.textContent = `👤 ${numeEchipa(stare.zi.coleg)}`;
      masinaBtn.textContent = stare.zi.depozit && !stare.car ? `🏭 La depozit · fără mașină ▾` : `🚚 ${stare.car ? eticheta(stare.car) : 'alege mașina'} · ${stare.zi.km} km ▾`;
    }

    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !cadru || e.source !== cadru.contentWindow) return;
      if (e.data?.type === 'ee-ruta-editeaza') editeazaZiua();
      if (e.data?.type === 'ee-ruta-antet') {
        norTag.textContent = e.data.nor || ''; norTag.title = e.data.titlu || '';
        coadaTag.textContent = e.data.coada || '';
        puncteTag.textContent = e.data.puncte || '';
        stareRuta.style.display = e.data.peRuta ? '' : 'none';
      }
      if (e.data?.type === 'ee-ruta-incheiata') { salveazaZiua({ ...stare.zi, ruta: false }, { faraInceput: true }); construiesteRuta(); }
    });

    ui = {
      peMasinaNoua() { afiseazaSus(); construiesteComenzi(); }, // masina schimbata pe drum: ruta stie deja
      peZiNoua(sariLaRuta = true) {
        afiseazaSus(); construiesteComenzi(); construiesteRuta();
        if (sariLaRuta && (stare.zi.ruta || stare.zi.depozit)) arata('ruta');
      },
      reincarca() { if (curenta === 'comenzi') comenzi?.reload?.(); },
      async schimbaMasinaPeRuta(m) {
        if (!cadru || !cadruGata) return { ok: false, mesaj: 'Ruta nu e încă încărcată. Deschide fila Rută și încearcă din nou.' };
        try { return await cadru.contentWindow.eeSoferSchimbaMasina(m); } catch (e) { return { ok: false }; }
      },
    };

    // Butonul „Comenzi” de dupa generarea unui PV: inchide ce a ramas deschis si arata fila Comenzi.
    window.eeSoferLaComenzi = () => { popAll(); arata('comenzi'); };

    afiseazaSus();
    construiestePv();
    construiesteComenzi();
    construiesteRuta();
    screen.append(top, panouri, bara);
    const ultima = citeste(KEY_FILA);
    arata(FILE.includes(ultima) ? ultima : (stare.zi.ruta || stare.zi.depozit ? 'ruta' : 'comenzi'));
    return screen;
  });
}

// ---------- pornirea ----------
// s79 (cerut de Ovidiu, 18.12): ACTUALIZARE AUTOMATĂ. Versiunile de pe server (sw.js al Șofer EE, al PV-ului și al rutei)
// se compară cu cele din telefon. După introducerea codului (login nou: zi nouă sau reconectare) → dacă telefonul e în urmă,
// se actualizează singur (ca butonul „Forțează actualizarea”). În timpul zilei nu se forțează (ruta / PV-ul în lucru):
// la revenirea în aplicație apare doar o bară „Versiune nouă — Actualizează”.
const KEY_FU = 'ee-sofer-fu'; // ultima actualizare automată încercată: { zi, tinta } — fără bucle dacă serverul încă dă versiunea veche
async function versiuneNoua() {
  try {
    const t = Date.now(), txt = (u) => fetch(new URL(u + '?v=' + t, import.meta.url), { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''));
    const [a, b, c] = await Promise.race([Promise.all([txt('./sw.js'), txt('../pv/sw.js'), txt('../ruta/sw.js')]), new Promise((_, no) => setTimeout(() => no(new Error('timp')), 8000))]);
    const srv = { sofer: (/'(sofer-ee-s\d+)'/.exec(a) || [])[1], pv: (/'(pv-euro-ecologic-v\d+)'/.exec(b) || [])[1], ruta: (/'(ruta-ee-v\d+)'/.exec(c) || [])[1] };
    if (!srv.sofer && !srv.pv) return null;
    let vechi = (srv.sofer && srv.sofer !== 'sofer-ee-' + SOFER_VERSION) || (srv.pv && srv.pv !== 'pv-euro-ecologic-' + PV_VERSION);
    if (!vechi && 'caches' in window) {   // ruta (cadrul ../ruta/) — după numele cache-ului ei
      const k = await caches.keys();
      vechi = Object.entries({ 'ruta-ee-': srv.ruta, 'pv-euro-ecologic-': srv.pv, 'sofer-ee-': srv.sofer })
        .some(([pre, v]) => v && k.some((x) => x.startsWith(pre)) && !k.includes(v));
    }
    return vechi ? [srv.sofer, srv.pv, srv.ruta].filter(Boolean).join('|') : null;
  } catch (e) { return null; }   // fără semnal: se lucrează cu ce e pe telefon
}
async function actualizeazaDacaENevoie() {
  const tinta = await versiuneNoua(); if (!tinta) return false;
  const f = citeste(KEY_FU) || {};
  if (f.zi === aziIso() && f.tinta === tinta) return false;   // am încercat deja azi spre aceeași versiune — nu intrăm în buclă
  scrie(KEY_FU, { zi: aziIso(), tinta });
  showToast('⟳ Se instalează ultima versiune a aplicației…');
  await new Promise((r) => setTimeout(r, 700));
  await forceUpdateApp();
  return true;
}
let barVerT = 0;
async function baraVersiune() {
  if (Date.now() - barVerT < 30 * 60000 || document.getElementById('ee-bara-ver')) return; barVerT = Date.now();
  if (!(await versiuneNoua())) return;
  const b = el('div', { id: 'ee-bara-ver', style: 'position:fixed;left:10px;right:10px;bottom:12px;z-index:9500;background:#0f3d6e;color:#fff;border-radius:12px;padding:10px 12px;display:flex;gap:10px;align-items:center;box-shadow:0 4px 14px rgba(0,0,0,.3);font-size:.9rem' }, [
    el('div', { style: 'flex:1;line-height:1.35' }, ['⟳ Există o versiune nouă a aplicației. Actualizează când termini ce ai în lucru.']),
    el('button', { class: 'btn', style: 'background:#fff;color:#0f3d6e;border:0;border-radius:8px;padding:8px 10px;font-weight:700;white-space:nowrap', onclick: () => forceUpdateApp() }, ['Actualizează']),
    el('button', { style: 'background:none;border:0;color:#fff;font-size:1.2rem;padding:0 4px', 'aria-label': 'Închide', onclick: () => b.remove() }, ['✕']),
  ]);
  document.body.appendChild(b);
}

async function boot() {
  if (screen.orientation && screen.orientation.lock) screen.orientation.lock('portrait').catch(() => {});

  // Zi noua: aplicatia porneste din nou cu „Cine ești?” (cerut 02.10) — login-ul se tine minte doar in aceeasi zi
  if (citeste(KEY_LOGAT) !== aziIso()) {
    // intai pleaca documentele ramase netrimise de ieri (cat mai e logat soferul lor)
    try { await Promise.race([Promise.all([flushPvQueue(), trimiteInceput()]), new Promise((r) => setTimeout(r, 8000))]); } catch (e) {}
    try { await signOut(); } catch (e) {}
    try { localStorage.removeItem(KEY_ZI); } catch (e) {}
  }
  // Deconectare + login din nou (chiar acelasi sofer, aceeasi zi) -> ziua se deschide din nou,
  // cu „Alege un coleg”; altfel ramanea colegul de dinainte (gasit de Ovidiu 03.10)
  let eraLogat = false;
  try { const p = await getCurrentProfile(); eraLogat = !!(p && p.active); } catch (e) {}
  await runLoginGate(); // login + semnatura + sincronizarea datelor (din /pv/)
  if (!eraLogat) { try { localStorage.removeItem(KEY_ZI); } catch (e) {} }
  // s79: după cod (login nou) → ultima versiune, înainte de deschiderea zilei; la pornire în aceeași zi doar o dată pe zi
  scrie(KEY_LOGAT, aziIso());   // înainte de actualizare — după reîncărcare nu mai cere codul încă o dată
  if ((!eraLogat || (citeste(KEY_FU) || {}).zi !== aziIso()) && !citeste(KEY_ZI) && await actualizeazaDacaENevoie()) return;
  checkBirthdays();

  await incarcaLocal();
  while (!stare.drivers.length || !stare.cars.length || !stare.depots.length) {
    const lipsa = [];
    if (!stare.drivers.length) lipsa.push('soferul');
    if (!stare.cars.length) lipsa.push('cel putin o masina activa');
    if (!stare.depots.length) lipsa.push('cel putin un depozit');
    await ecranDateLipsa(lipsa);
    await incarcaLocal();
  }

  // Ziua deschisa azi se tine minte; zi noua (sau masina disparuta) -> „Alege un coleg” + „Ziua de azi”
  const z = citeste(KEY_ZI);
  // Alt sofer pe acelasi telefon (deconectare + alt nume) -> ziua se deschide din nou, cu „Alege un coleg”
  if (z && z.zi === aziIso() && z.sofer === stare.driver.name && (masinaDupaId(z.carId) || z.depozit)) {
    stare.zi = z;
    stare.car = masinaDupaId(z.carId);
  } else {
    await deschideZiua();
    scrie(KEY_FILA, null); // dimineata: fila Rută daca s-a generat ruta, altfel Comenzi
  }

  ecranFile();
  trimiteInceput();
  window.addEventListener('online', () => trimiteInceput());

  // La revenirea in aplicatie: date noi din GestiuneEE; zi noua -> se redeschide ziua
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (stare.zi?.zi !== aziIso()) { location.reload(); return; }
    baraVersiune();   // s79: doar informare în timpul zilei
    trimiteInceput();
    await resincronizeaza();
    await incarcaLocal();
    stare.car = masinaDupaId(stare.zi.carId) || stare.car;
    ui?.reincarca();
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(new URL('./sw.js', import.meta.url).href, { scope: new URL('./', import.meta.url).href })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
    let reincarcat = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reincarcat) return;
      reincarcat = true;
      location.reload();
    });
  });
}

boot();
