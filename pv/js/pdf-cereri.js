// pdf-cereri.js — construieste documentele modulului "Cereri / Documente"
// (Cerere de Concediu de Odihna, Cerere de Invoire, Cerere de Demisie — Caz 1
// si Caz 2), ca pagini ".doc-page" identice ca aspect vizual (antet, footer,
// tipografie) cu Procesul Verbal — refolosim direct clasele .doc-* din
// css/print.css si helperele deja existente in pdf-print.js (esc, running
// Footer), ca cele doua tipuri de documente sa ramana perfect consistente.
// Continutul text/legal este pastrat cat mai aproape de aplicatia veche
// (APK), extras din exemplele furnizate de utilizator (folderul EXEMPLE):
// un PDF generat real (Cerere de Concediu) + 13 capturi de ecran care acopera
// meniul, cele 3 formulare si documentele generate (inclusiv ambele cazuri
// de Demisie). Micile inconsistente observate intre documentele vechi (ex:
// "C.I. seria si nr." la Concediu vs doar "C.I. seria" la Invoire/Demisie)
// au fost uniformizate aici la varianta completa.
//
// Documentele NU se numeroteaza si nu se salveaza in istoricul aplicatiei
// (spre deosebire de PV) — sunt generate direct din formular si trimise mai
// departe (WhatsApp/altă aplicatie) prin acelasi ecran openPrintPreview() din
// pdf-print.js, fara nicio duplicare de UI/logica de generare PDF.

// v106 (cerut de Ovidiu, 14.12): forma noua, comuna cu GestiuneEE — vezi cerere-layout.js
// (antet cu siglele aliniate, Catre/Sediul social, Nr. inregistrare, Domnule Director,
// tabel cu perioada, REZERVAT CONDUCERII cu data ca camp de formular in PDF).
import { formatDateRo } from './utils.js';
import { cererePageHtml, concediuBody, invoireBody, acordBody, demisieBody } from './cerere-layout.js';

function pagina({ title, bodyHtml, driver, depot, isPreview }) {
  return cererePageHtml({
    title,
    bodyHtml,
    nume: driver?.name,
    semnaturaUrl: driver?.signatureDataUrl,
    dataEmitere: formatDateRo(new Date()),
    depot: { nume: depot?.name, adresa: depot?.address, reprezentant: depot?.representativeName, email: depot?.representativeEmail, telefon: depot?.representativePhone },
    isPreview,
  });
}

export function buildCerereConcediuHtml({ driver, depot, dataInceputLabel, dataSfarsitLabel, zileLucratoare, isPreview = false }) {
  return pagina({ title: 'CERERE DE CONCEDIU DE ODIHNA', driver, depot, isPreview,
    bodyHtml: concediuBody({ nume: driver?.name, ci: driver?.ci, functia: driver?.functia, de: dataInceputLabel, pana: dataSfarsitLabel, zile: zileLucratoare }) });
}

export function buildCerereInvoireHtml({ driver, depot, dataLabel, oraInceput, oraSfarsit, motiv, recuperareOre, isPreview = false }) {
  return pagina({ title: 'CERERE DE INVOIRE', driver, depot, isPreview,
    bodyHtml: invoireBody({ nume: driver?.name, ci: driver?.ci, functia: driver?.functia, data: dataLabel, oraInceput, oraSfarsit, motiv, recuperare: recuperareOre }) });
}

export function buildCerereDemisieHtml({ driver, depot, caz, subcaz, dataIncetareLabel, zileLucratoare, mentiuni, isPreview = false }) {
  if (caz === 1) {
    return pagina({ title: 'CERERE DE INCETARE C.I.M. PRIN ACORDUL PARTILOR', driver, depot, isPreview,
      bodyHtml: acordBody({ nume: driver?.name, ci: driver?.ci, functia: driver?.functia, data: dataIncetareLabel, mentiuni }) });
  }
  return pagina({ title: 'NOTIFICARE DE DEMISIE', driver, depot, isPreview,
    bodyHtml: demisieBody({ nume: driver?.name, ci: driver?.ci, functia: driver?.functia, data: dataIncetareLabel, zile: zileLucratoare, conducere: subcaz === 'conducere', mentiuni }) });
}
