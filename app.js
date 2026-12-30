"use strict";

const $ = (id) => document.getElementById(id);
const CONCEPT = "stappentrainer-concept-v1";
const STUKKEN = {
  p: ["pawn", "pion"], n: ["knight", "paard"], b: ["bishop", "loper"],
  r: ["rook", "toren"], q: ["queen", "dame"], k: ["king", "koning"],
};
const LABELS = { goed: "Goed", fout: "Fout", overgeslagen: "Overgeslagen", open: "Zelf nakijken" };
let bladen = [];
let pogingen = [];
let excel = [];
let blad = null;
let concept = leesConcept();
let laden = false;
let inleveren = false;
let alleResultaten = false;

function element(tag, tekst = "", klasse = "") {
  const node = document.createElement(tag);
  node.textContent = tekst;
  node.className = klasse;
  return node;
}

function knop(tekst, actie, klasse = "") {
  const node = element("button", tekst, klasse);
  node.type = "button";
  node.addEventListener("click", actie);
  return node;
}

async function api(pad, opties) {
  if (browserVersie) return browserApi(pad, opties);
  const antwoord = await fetch(pad, opties);
  const gegevens = await antwoord.json();
  if (!antwoord.ok) throw new Error(gegevens.fout || "De Stappentrainer kon het verzoek niet verwerken.");
  return gegevens;
}

function melding(tekst = "") {
  $("melding").textContent = tekst;
  $("melding").hidden = !tekst;
}

function leesConcept() {
  try {
    const data = JSON.parse(localStorage.getItem(CONCEPT));
    if (data?.id && data.blad && Number.isInteger(data.begin) && data.antwoorden) return data;
  } catch {
    return null;
  }
  return null;
}

function bewaarConcept() {
  try {
    if (concept) localStorage.setItem(CONCEPT, JSON.stringify(concept));
    else localStorage.removeItem(CONCEPT);
  } catch {
    melding("Je browser kan dit concept niet bewaren. Houd dit tabblad open tot je het blad inlevert.");
  }
}

function selecties(selectie, opties, gewenst) {
  selectie.replaceChildren(...opties.map(([waarde, naam]) => new Option(naam, waarde)));
  if (opties.some(([waarde]) => waarde === gewenst)) selectie.value = gewenst;
  selectie.disabled = !opties.length;
}

function tijd(duur) {
  duur = Math.floor(duur);
  const minuten = String(Math.floor(duur / 60)).padStart(2, "0");
  return minuten + ":" + String(duur % 60).padStart(2, "0");
}

function tellen() {
  if (!blad || !concept) return;
  const aantal = Object.values(concept.antwoorden).filter((waarde) => waarde.trim()).length;
  $("voortgang").textContent = aantal + " / " + blad.opgaven.length;
  $("tijd").textContent = tijd(Math.floor((Math.max(concept.begin, Date.now()) - concept.begin) / 1000));
  document.querySelectorAll("[data-stellingtijd]").forEach((node) => {
    node.textContent = tijd(Math.floor(stellingMillis(node.dataset.stellingtijd) / 1000));
  });
}

function stellingMillis(vak) {
  const timer = concept?.tijden?.[vak];
  return (timer?.millis || 0) + (timer?.start ? Math.max(0, Date.now() - timer.start) : 0);
}

function pauzeerStellingen() {
  if (!concept) return;
  for (const [vak, timer] of Object.entries(concept?.tijden || {})) {
    timer.millis = stellingMillis(vak);
    timer.start = null;
  }
  bewaarConcept();
}

function startStelling(vak) {
  if (concept?.inzending) return;
  if (concept?.tijden?.[vak]?.start) return;
  pauzeerStellingen();
  concept.tijden ??= {};
  concept.tijden[vak] ??= { millis: 0 };
  concept.tijden[vak].start = Date.now();
  bewaarConcept();
  tellen();
}

function paginaOpties(gewenst) {
  const opties = bladen.filter((item) => item.boek === $("boek").value);
  selecties($("blad"), opties.map((item) => [item.id, "Blad " + item.nummer + " · " + item.titel]), gewenst);
  statusKeuze();
}

function statusKeuze() {
  $("start").disabled = laden || inleveren || !$("blad").value;
  $("start").textContent = concept?.blad === $("blad").value ? "Hervat oefenblad" : "Start oefenblad";
  $("boek").disabled = laden || inleveren || !bladen.length;
  $("blad").disabled = laden || inleveren || !$("blad").value;
  $("hervat").disabled = laden || inleveren;
  $("concept").hidden = $("hervat").hidden = !concept || Boolean(blad);
  if (blad) return;
  const gekozen = bladen.find((item) => item.id === $("blad").value);
  $("broodkruimel").textContent = gekozen?.boek || "Stappenmethode";
  $("titel").textContent = gekozen?.titel || "Oefen een blad";
  $("blad-info").textContent = gekozen
    ? "Blad " + gekozen.nummer + " · " + gekozen.aantal + " opgaven · " + gekozen.nakijkbaar + " automatisch nakijkbaar"
    : browserVersie ? "Laad je oefenbladen uit OneDrive om te beginnen." : "Kies een werkboek en bladzijde.";
}

function bevestig(vraag, toelichting, tekst) {
  const dialoog = $("bevestiging");
  $("vraag").textContent = vraag;
  $("toelichting").textContent = toelichting;
  $("bevestig").textContent = tekst;
  dialoog.returnValue = "";
  return new Promise((resolve) => {
    dialoog.addEventListener("close", () => resolve(dialoog.returnValue === "ja"), { once: true });
    dialoog.showModal();
  });
}

async function start(id) {
  if (!id || laden || inleveren || (blad && blad.id === id)) return;
  laden = true;
  statusKeuze();
  try {
    if (concept && concept.blad !== id && !await bevestig(
      "Ander oefenblad starten?", "De antwoorden op het begonnen blad worden dan gewist.", "Start ander blad",
    )) return;
    melding();
    const gegevens = await api("/api/blad?id=" + encodeURIComponent(id));
    const bladGewijzigd = concept?.blad === id && concept.revisie !== gegevens.revisie;
    if (bladGewijzigd && !await bevestig(
      "Gewijzigd oefenblad starten?", "Je eerdere antwoorden horen bij een vorige versie van dit blad.", "Start opnieuw",
    )) return;
    if (concept?.blad !== id || bladGewijzigd) {
      concept = { id: crypto.randomUUID(), blad: id, revisie: gegevens.revisie, begin: Date.now(), antwoorden: {} };
    }
    blad = gegevens;
    if (concept.ingeleverd?.length) {
      blad = { ...blad, opgaven: blad.opgaven.filter((opgave) => !concept.ingeleverd.includes(opgave.vak)) };
    }
    concept.tijden ??= {};
    bewaarConcept();
    $("boek").value = blad.boek;
    paginaOpties(blad.id);
    tekenBlad();
    $("borden").inert = Boolean(concept.inzending);
    if (concept.inzending) melding("Een inzending wacht op bevestiging. Klik op Klaar om opnieuw op te slaan.");
  } catch (fout) {
    melding(fout.message);
  } finally {
    laden = false;
    statusKeuze();
  }
}

function veldPlaatsing(fen) {
  const bezet = new Map();
  fen.split(" ")[0].split("/").forEach((rij, index) => {
    let kolom = 0;
    for (const teken of rij) {
      if (STUKKEN[teken.toLowerCase()]) {
        bezet.set("abcdefgh"[kolom] + (8 - index), teken);
        kolom++;
      } else {
        kolom += Number(teken);
      }
    }
  });
  return bezet;
}

function maakBord(opgave, kiesZet, invoer, gespeeldeZet) {
  if (!opgave.fen) {
    return element("div", "Voor dit vak is geen digitaal bord beschikbaar. Gebruik het gedrukte blad.", "geen-bord");
  }
  const omhulsel = element("div", "", "cg-wrap");
  const bord = element("cg-board", "", "bord");
  const promotie = element("div", "", "keuze-promotie");
  promotie.hidden = true;
  omhulsel.append(bord, promotie);
  const fen = gespeeldeZet?.[1].fen || opgave.fen;
  const bezet = veldPlaatsing(fen);
  const actief = Boolean(!gespeeldeZet && kiesZet && Object.keys(opgave.zetten).length);
  const zwartOnder = opgave.fen.split(" ")[1] === "b";
  const files = zwartOnder ? "hgfedcba" : "abcdefgh";
  const rangnummers = zwartOnder ? "12345678" : "87654321";
  bord.setAttribute("role", "group");
  bord.setAttribute("aria-label", "Opgave " + opgave.vak + ", " + kleurAanZet(fen).toLowerCase());
  const mogelijkheden = Object.entries(opgave.zetten || {});
  const velden = new Map();
  let geselecteerd = "";

  function markeer(herkomst, doel = "") {
    for (const [vierkant, vak] of velden) {
      vak.classList.toggle("markering", vierkant === herkomst || vierkant === doel);
      vak.classList.toggle("bestemming", Boolean(geselecteerd) && mogelijkheden.some(
        ([uci]) => uci.startsWith(geselecteerd + vierkant),
      ));
    }
  }

  function speel(herkomst, doel) {
    const zetten = mogelijkheden.filter(([uci]) => uci.startsWith(herkomst + doel));
    if (!zetten.length) return false;
    geselecteerd = "";
    markeer(herkomst, doel);
    if (zetten.length === 1) {
      kiesZet(zetten[0][1].notatie);
    } else {
      promotie.replaceChildren(...zetten.map(([, zet]) => knop(zet.notatie, () => {
        kiesZet(zet.notatie);
        promotie.hidden = true;
        invoer.focus();
      })));
      promotie.hidden = false;
      promotie.firstElementChild.focus();
    }
    return true;
  }

  for (const [rij, rang] of [...rangnummers].entries()) {
    for (const [kolom, file] of [...files].entries()) {
      const vierkant = file + rang;
      const teken = bezet.get(vierkant);
      const veld = element(actief ? "button" : "div", "", "veld");
      const label = [vierkant];
      if (teken) {
        const [type, naam] = STUKKEN[teken.toLowerCase()];
        const wit = teken === teken.toUpperCase();
        label.push((wit ? "wit " : "zwart ") + naam);
        const stuk = element("piece", "", type + (wit ? " white" : " black"));
        stuk.setAttribute("aria-hidden", "true");
        veld.append(stuk);
      }
      if (kolom === 0) veld.append(element("span", rang, "coördinaat rang"));
      if (rij === 7) veld.append(element("span", file, "coördinaat lijn"));
      veld.setAttribute("aria-label", label.join(", "));
      if (actief) {
        veld.type = "button";
        veld.tabIndex = rij === 0 && kolom === 0 ? 0 : -1;
        veld.addEventListener("focus", () => {
          bord.querySelector("[tabindex='0']")?.setAttribute("tabindex", "-1");
          veld.tabIndex = 0;
        });
        veld.addEventListener("keydown", (event) => {
          const richting = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[event.key];
          if (!richting || (richting === -1 && kolom === 0) || (richting === 1 && kolom === 7)) return;
          event.preventDefault();
          bord.children[rij * 8 + kolom + richting]?.focus();
        });
        const kanZetten = mogelijkheden.some(([uci]) => uci.startsWith(vierkant));
        veld.addEventListener("click", () => {
          promotie.hidden = true;
          if (geselecteerd && speel(geselecteerd, vierkant)) return;
          geselecteerd = kanZetten && geselecteerd !== vierkant ? vierkant : "";
          markeer(geselecteerd);
        });
        veld.draggable = kanZetten;
        veld.addEventListener("dragstart", (event) => {
          event.dataTransfer.setData("text/plain", vierkant);
          event.dataTransfer.effectAllowed = "move";
          geselecteerd = vierkant;
          markeer(vierkant);
        });
        veld.addEventListener("dragover", (event) => {
          if (geselecteerd) event.preventDefault();
        });
        veld.addEventListener("drop", (event) => {
          event.preventDefault();
          if (geselecteerd) speel(geselecteerd, vierkant);
        });
      } else {
        veld.setAttribute("role", "img");
      }
      velden.set(vierkant, veld);
      bord.append(veld);
    }
  }
  if (gespeeldeZet) {
    const [uci] = gespeeldeZet;
    markeer(uci.slice(0, 2), uci.slice(2, 4));
  }
  return omhulsel;
}

function kleurAanZet(fen) {
  return fen.split(" ")[1] === "w" ? "Wit aan zet" : "Zwart aan zet";
}

function kaartKop(vak, fen) {
  const kop = element("div", "", "kaart-kop");
  kop.append(element("h3", "Opgave " + vak));
  if (fen) kop.append(element("span", kleurAanZet(fen)));
  return kop;
}

function tekenBlad() {
  $("broodkruimel").textContent = blad.boek;
  $("titel").textContent = blad.titel;
  $("blad-info").textContent = "Blad " + blad.nummer + " · " + blad.nakijkbaar + " van " + blad.opgaven.length + " automatisch nakijkbaar";
  $("sessie").hidden = $("instructie").hidden = $("inleverstrook").hidden = false;
  $("borden").replaceChildren(...blad.opgaven.map((opgave) => {
    const kaart = element("article", "", "paneel kaart");
    const kop = kaartKop(opgave.vak, opgave.fen);
    const bordhouder = element("div");
    const antwoordRegel = element("div", "", "antwoord-regel");
    const timerRegel = element("div", "", "acties");
    const klok = element("strong");
    klok.dataset.stellingtijd = opgave.vak;
    timerRegel.append(klok, knop("Start tijd", () => startStelling(opgave.vak)),
      knop("Pauze", () => { pauzeerStellingen(); tellen(); }),
      knop("Lever deze stelling in", () => klaar(opgave.vak)));
    const antwoordKop = element("div", "", "antwoord-kop");
    const invoer = element("input");
    invoer.id = "zet-" + opgave.vak;
    invoer.maxLength = 160;
    invoer.autocomplete = "off";
    invoer.spellcheck = false;
    invoer.value = concept.antwoorden[opgave.vak] || "";
    const label = element("label", opgave.nakijkbaar ? "Jouw eerste zet" : "Jouw antwoord");
    label.htmlFor = invoer.id;
    const wissen = knop("Zet wissen", () => invullen(""), "wissen");
    antwoordKop.append(label, wissen);
    antwoordRegel.append(antwoordKop, invoer);
    const beschikbareZetten = Object.entries(opgave.zetten);
    let getoondeZet;

    function tekenStelling() {
      const gespeeld = beschikbareZetten.find(([, zet]) => zet.notatie === invoer.value.trim());
      const uci = gespeeld?.[0] || "";
      wissen.hidden = !invoer.value;
      if (uci === getoondeZet) return;
      getoondeZet = uci;
      bordhouder.replaceChildren(maakBord(opgave, invullen, invoer, gespeeld));
      if (opgave.fen) kop.lastElementChild.textContent = kleurAanZet(gespeeld?.[1].fen || opgave.fen);
    }

    function bewaarAntwoord() {
      startStelling(opgave.vak);
      concept.antwoorden[opgave.vak] = invoer.value;
      bewaarConcept();
      tellen();
      tekenStelling();
    }

    function invullen(zet) {
      invoer.value = zet;
      bewaarAntwoord();
      invoer.focus({ preventScroll: true });
    }
    invoer.addEventListener("input", bewaarAntwoord);
    invoer.addEventListener("focus", () => startStelling(opgave.vak));
    bordhouder.addEventListener("pointerdown", () => startStelling(opgave.vak));
    bordhouder.addEventListener("focusin", () => startStelling(opgave.vak));
    tekenStelling();
    kaart.append(kop, timerRegel, bordhouder, antwoordRegel);
    if (opgave.aanloop.length) kaart.append(element("p", "Aanloop uit het boek · " + opgave.aanloop.join(" "), "noot"));
    if (!opgave.nakijkbaar) kaart.append(element("p", "Zelf nakijken met het antwoordenblad.", "noot"));
    return kaart;
  }));
  tellen();
}

async function klaar(vak) {
  if (!blad || inleveren || laden) return;
  vak = concept.inzending?.vak ?? vak;
  const los = concept.inzending?.los ?? Number.isInteger(vak);
  const vakken = los ? [vak] : blad.opgaven.map((opgave) => opgave.vak);
  inleveren = true;
  $("klaar").disabled = $("klaar-onderaan").disabled = true;
  statusKeuze();
  try {
    const open = vakken.filter((nummer) => !concept.antwoorden[nummer]?.trim()).length;
    if (!concept.inzending && open && !await bevestig(
      "Oefenblad inleveren?", open + " opgave(n) zijn nog leeg.", "Toch inleveren",
    )) return;
    melding();
    pauzeerStellingen();
    $("borden").inert = true;
    if (!concept.inzending) {
      concept.inzending = {
        los, vak,
        inhoud: JSON.stringify({ ...concept, vakken, einde: Math.max(concept.begin, Date.now()) }),
      };
      bewaarConcept();
    }
    const poging = await api("/api/pogingen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: concept.inzending.inhoud,
    });
    delete concept.inzending;
    if (los && blad.opgaven.length > 1) {
      blad = { ...blad, opgaven: blad.opgaven.filter((opgave) => opgave.vak !== vak) };
      delete concept.antwoorden[vak];
      delete concept.tijden[vak];
      concept.ingeleverd = [...(concept.ingeleverd || []), vak];
      concept.id = crypto.randomUUID();
      bewaarConcept();
      tekenBlad();
      melding("Stelling " + vak + " opgeslagen. Je kunt verder met de overige stellingen.");
      return;
    }
    concept = blad = null;
    bewaarConcept();
    $("sessie").hidden = $("instructie").hidden = $("inleverstrook").hidden = true;
    $("borden").replaceChildren();
    await tab("resultaten", poging.id);
  } catch (fout) {
    melding(fout.message + (concept?.inzending ? " Klik op Klaar om dezelfde inzending opnieuw op te slaan." : ""));
  } finally {
    inleveren = false;
    $("klaar").disabled = $("klaar-onderaan").disabled = false;
    $("borden").inert = Boolean(concept?.inzending);
    statusKeuze();
  }
}

function samenvatting(poging) {
  return poging.regels.reduce((totalen, regel) => {
    totalen[regel.status]++;
    return totalen;
  }, { goed: 0, fout: 0, overgeslagen: 0, open: 0 });
}

function formaatDatum(datum) {
  return new Intl.DateTimeFormat("nl-NL", {dateStyle: "short", timeStyle: "short"}).format(new Date(datum));
}

async function laadResultaten(id) {
  const eerder = id || $("poging").value;
  pogingen = await api("/api/pogingen");
  selecties($("poging"), pogingen.map((p) => [p.id, p.boek + " · Blad " + p.nummer + " · " + formaatDatum(p.einde)]), eerder);
  $("export").disabled = !pogingen.length;
  alleResultaten = false;
  tekenAnalyse();
}

function tekenAnalyse() {
  const poging = pogingen.find((p) => p.id === $("poging").value);
  const overzicht = $("analyse");
  overzicht.replaceChildren();
  if (!poging) {
    overzicht.append(element("p", "Na je eerste oefenblad verschijnt hier je resultaat.", "paneel"));
    return;
  }
  const kop = element("div", "", "paneel resultaat-kop");
  const { goed, fout, overgeslagen, open } = samenvatting(poging);
  kop.append(element("h2", poging.boek + " · Blad " + poging.nummer + " · " + poging.titel));
  const statistieken = element("div", "", "statistieken");
  const nakijkbaar = goed + fout + overgeslagen;
  for (const tekst of [
    tijd(poging.duur) + " tijd",
    nakijkbaar ? goed + " / " + nakijkbaar + " goed" : "Zelf nakijken",
    fout + " fout", overgeslagen + " overgeslagen", open + " zonder nakijkmodel",
  ]) statistieken.append(element("strong", tekst));
  kop.append(statistieken);
  const acties = element("div", "", "acties");
  const bespreekbaar = poging.regels.filter(verbeterpunt);
  if (bespreekbaar.length) {
    acties.append(knop("Download AI-bespreking", () => downloadTekst(aiBespreking(poging), "stappentrainer-bespreking.md")));
  }
  if (fout || overgeslagen) {
    const thema = poging.thema === "Mix" ? "de gemiste diagrammen" : "het thema " + poging.thema;
    kop.append(element("p", "Oefensuggestie · Herhaal " + thema + ". Reken eerst de sterkste reactie van de tegenstander uit en vergelijk daarna met de getoonde variant.", "advies"));
  }
  if (bladen.some((item) => item.id === poging.blad)) {
    acties.append(knop("Oefen dit blad opnieuw", () => openOefenblad(poging.blad), "primair"));
  }
  const verwant = poging.thema !== "Mix" && bladen.find(
    (item) => item.id !== poging.blad && item.thema === poging.thema && item.nakijkbaar,
  );
  if (verwant) acties.append(knop("Oefen ook blad " + verwant.nummer + " · " + verwant.boek, () => openOefenblad(verwant.id)));
  if (goed && (fout || overgeslagen || open)) {
    acties.append(knop(alleResultaten ? "Toon verbeterpunten" : "Toon alle antwoorden", () => {
      alleResultaten = !alleResultaten;
      tekenAnalyse();
    }));
  }
  kop.append(acties);
  overzicht.append(kop);
  const regels = goed === poging.regels.length || alleResultaten
    ? poging.regels : poging.regels.filter((regel) => regel.status !== "goed" || verbeterpunt(regel));
  const kaarten = element("div", "", "borden");
  for (const regel of regels) {
    const kaart = element("article", "", "paneel kaart resultaatkaart");
    kaart.append(kaartKop(regel.vak, regel.fen), maakBord(regel));
    kaart.append(element("p", LABELS[regel.status], regel.status));
    kaart.append(element("p", "Jouw antwoord · " + (regel.antwoord || "Leeg")));
    kaart.append(element("p", regel.duur == null ? "Tijd per stelling onbekend" : "Tijd per stelling · " + tijd(regel.duur) + (regel.duur > 60 ? " · langer dan één minuut" : "")));
    if (regel.ongeldigeZet) kaart.append(element("p", "Deze invoer is niet herkend als een legale zet in de stelling.", "noot"));
    if (regel.oplossingen.length) {
      kaart.append(element("p", regel.bron + " · " + regel.oplossingen.map((model) => model.zet).join(" of ")));
      for (const oplossing of regel.oplossingen) {
        if (oplossing.variant && oplossing.variant !== oplossing.zet) {
          kaart.append(element("p", "Voorbeeldvariant · " + oplossing.variant, "noot"));
        }
        if (oplossing.uitleg) kaart.append(element("p", oplossing.uitleg, "noot"));
      }
    }
    kaarten.append(kaart);
  }
  overzicht.append(kaarten);
}

async function openOefenblad(id) {
  await tab("oefenen");
  await start(id);
}

function verbeterpunt(regel) {
  return regel.status === "fout" || regel.status === "overgeslagen" || regel.duur > 60;
}

function aiBespreking(poging) {
  const tekst = ["# Stappentrainer bespreken", "",
    "Help mij deze stellingen stap voor stap in het Nederlands te bespreken. Vraag eerst wat ik zag en welke kandidaten ik overwoog. Controleer concrete zetten en de sterkste tegenreactie met Stockfish als die beschikbaar is. Vermeld de engine, denktijd of diepte en het scoreperspectief. Geef aan wanneer enginecontrole ontbreekt. Gebruik internationale stukletters in zetreeksen.", "",
    "Bij een dubbele aanval zoeken we eerst de doelen (materiaal, koning en/of veld), daarna de zet en het vervolg. Bij een voordelige ruil bekijken we eerst slaan en terugslaan, daarna gewonnen en ingeleverde materiaalwaarde.", "",
    poging.boek + " · Blad " + poging.nummer + " · " + poging.titel,
    "Poging van " + formaatDatum(poging.einde), ""];
  for (const regel of poging.regels.filter(verbeterpunt)) {
    tekst.push("## Stelling " + regel.vak, "",
      "Resultaat volgens nakijkmodel — " + LABELS[regel.status],
      "Tijd — " + (regel.duur == null ? "onbekend" : regel.duur.toFixed(2) + " seconden"),
      "Mijn antwoord zoals ingevoerd — " + (regel.antwoord || "leeg"), "");
    if (regel.fen) tekst.push("```fen", regel.fen, "```", "");
    else tekst.push("Digitale stelling ontbreekt. Vraag mij om het diagram bij dit blad en vak.", "");
    tekst.push("Referentie uit " + (regel.bron || "het beschikbare nakijkmodel") + " (oorspronkelijke notatie)");
    for (const model of regel.oplossingen) {
      tekst.push([model.zet, model.variant, model.uitleg].filter(Boolean).join(" · "));
    }
    tekst.push("");
  }
  return tekst.join("\n");
}

function downloadTekst(tekst, naam) {
  const url = URL.createObjectURL(new Blob([tekst], { type: "text/markdown;charset=utf-8" }));
  const link = element("a");
  link.href = url;
  link.download = naam;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exporteer() {
  const bestand = new Blob([JSON.stringify({ versie: 1, pogingen }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(bestand);
  const link = element("a");
  link.href = url;
  link.download = "stappentrainer-logboek.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function laadExcel() {
  excel = await api("/api/excel");
  const boeken = [...new Set(excel.map((regel) => regel.boek))];
  selecties($("excel-boek"), boeken.map((boek) => [boek, boek]), $("excel-boek").value);
  tekenExcel();
}

function tekenExcel() {
  const regels = excel.filter((regel) => regel.boek === $("excel-boek").value);
  $("excel-regels").replaceChildren(...regels.map((regel) => {
    const details = element("details");
    const samenvatting = [
      "Blad " + regel.pagina, regel.titel, regel.score && regel.score + " goed",
      regel.tijd && "Tijd " + regel.tijd, regel.datum,
    ].filter(Boolean);
    details.append(element("summary", samenvatting.join(" · ")));
    const zetten = element("dl");
    for (const [nummer, zet] of Object.entries(regel.zetten)) {
      const antwoord = element("div");
      antwoord.append(element("dt", "Opgave " + nummer), element("dd", zet));
      zetten.append(antwoord);
    }
    details.append(zetten);
    return details;
  }));
}

async function tab(naam, poging) {
  if (naam !== "oefenen") pauzeerStellingen();
  melding();
  for (const button of document.querySelectorAll("nav button")) {
    const actief = button.dataset.tab === naam;
    $(button.dataset.tab).hidden = !actief;
    if (actief) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  try {
    if (naam === "resultaten") await laadResultaten(poging);
    if (naam === "excel") await laadExcel();
  } catch (fout) {
    melding(fout.message);
  }
}

async function init() {
  try {
    bladen = await api("/api/bladen");
    $("bladkeuze").hidden = browserVersie && !bladen.length;
    const boeken = [...new Set(bladen.map((item) => item.boek))];
    const beginblad = bladen.find((item) => item.id === concept?.blad) ||
      bladen.find((item) => item.boek === "Stap 4 extra" && item.nummer === 2) || bladen[0];
    selecties($("boek"), boeken.map((boek) => [boek, boek]), beginblad?.boek);
    paginaOpties(beginblad?.id);
  } catch (fout) {
    melding(fout.message);
  }
}

$("boek").addEventListener("change", () => paginaOpties());
$("blad").addEventListener("change", statusKeuze);
$("start").addEventListener("click", () => start($("blad").value));
$("hervat").addEventListener("click", () => start(concept?.blad));
$("klaar").addEventListener("click", () => klaar());
$("klaar-onderaan").addEventListener("click", () => klaar());
$("poging").addEventListener("change", () => { alleResultaten = false; tekenAnalyse(); });
$("excel-boek").addEventListener("change", tekenExcel);
$("export").addEventListener("click", exporteer);
for (const button of document.querySelectorAll("nav button")) {
  button.addEventListener("click", () => tab(button.dataset.tab));
}
$("import-web").hidden = !browserVersie;
$("export-web").hidden = browserVersie;
if (browserVersie) {
  const oneDrive = $("open-onedrive");
  const invoer = $("trainerbestand");
  let auth;
  let aanmeldFout;
  startOneDrive()
    .then((client) => { auth = client; })
    .catch((fout) => { aanmeldFout = fout; })
    .finally(() => { if (!laden) oneDrive.disabled = false; });

  async function laadBron(leesBestand, bezig) {
    if (laden || inleveren) return;
    if (blad) {
      melding("Lever het geopende oefenblad eerst in.");
      return;
    }
    laden = invoer.disabled = oneDrive.disabled = true;
    statusKeuze();
    melding(bezig);
    try {
      await importeerTrainerbestand(await leesBestand());
      melding();
      await init();
    } catch (fout) {
      melding(fout.errorCode === "user_cancelled" ? "Microsoft-aanmelding geannuleerd." : fout.message);
    } finally {
      laden = invoer.disabled = false;
      oneDrive.disabled = !auth && !aanmeldFout;
      statusKeuze();
    }
  }

  oneDrive.addEventListener("click", () => laadBron(async () => {
    if (aanmeldFout) throw aanmeldFout;
    return haalTrainerbestand(await oneDriveToken(auth));
  }, "OneDrive openen…"));

  invoer.addEventListener("change", async () => {
    const bestand = invoer.files[0];
    if (bestand) await laadBron(() => bestand, "Trainerbestand importeren…");
    invoer.value = "";
  });
  navigator.serviceWorker?.register("./sw.js").catch(() => {});
} else {
  const knop = $("schrijf-onedrive");
  knop.addEventListener("click", async () => {
    knop.disabled = true;
    melding("Trainerbestand maken…");
    try {
      await api("/api/onedrive-bestand", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      melding("Trainerbestand opgeslagen. Laad het in de webapp zodra OneDrive klaar is met synchroniseren.");
    } catch (fout) {
      melding(fout.message);
    } finally {
      knop.disabled = false;
    }
  });
}
setInterval(tellen, 1000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauzeerStellingen();
});
window.addEventListener("pagehide", pauzeerStellingen);
init();
