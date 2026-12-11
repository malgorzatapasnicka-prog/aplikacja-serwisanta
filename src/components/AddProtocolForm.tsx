"use client";

import { FirebaseError } from "firebase/app";
import { doc, setDoc, updateDoc } from "firebase/firestore";
import { ChangeEvent, FormEvent, useEffect, useState, type ReactNode } from "react";
import { KOLEKCJE } from "@/lib/collections";
import { getDb } from "@/lib/firebase";
import { czyBladTrwaly, dodajDoKolejki, przetworzKolejkePlikow, zapiszPlikWStorage } from "@/lib/kolejkaPlikow";
import { brakSieci as telefonBezSieci, zapiszBezCzekania } from "@/lib/zapisOffline";
import { zapiszKopieProtokoluNaTelefonie } from "@/lib/kopiaProtokolu";
import { nastepnyNumerProtokolu } from "@/lib/widokProtokolu";
import { PodpisNaEkranie } from "@/components/PodpisNaEkranie";
import {
  ETYKIETY_CZYNNOSCI,
  RODZAJE_GAZU,
  pustaChecklista,
  stanCzynnosci,
  type ChecklistaProtokolu,
  type CzynnoscProtokolu,
  type KluczChecklisty,
  type Protokol,
  type StanChecklisty,
  type StanCzynnosci,
  type WynikKontroli,
} from "@/types/protokol";

type AddProtocolFormProps = {
  klientId: string;
  imieNazwisko: string;
  numerKotla?: string;
  numeryKotlow?: string[];
  nazwaKotla?: string;
  numeryProtokolow?: string[];
  /** Gotowy protokół. Zapis nadpisuje ten sam dokument. */
  protokol?: Protokol;
  onClose: () => void;
};

type FormularzProtokolu = {
  nazwaRaportu: string;
  dataPrzegladu: string;
  czynnosci: CzynnoscProtokolu;
  modelKotla: string;
  numerKotla: string;
  wybraneKotly: string[];
  mocNominalna: string;
  sterownik: string;
  zadanaTemperaturaGrzania: string;
  maksymalnaTemperaturaZasilania: string;
  status: string;
  wynikSzczelnosci: WynikKontroli;
  cisnienieCO: string;
  cisnienieCONieDotyczy: boolean;
  wynikLancucha: WynikKontroli;
  cisnienieNaczynia: string;
  cisnienieNaczyniaNieDotyczy: boolean;
  czyszczenieWymiennika: StanCzynnosci;
  czyszczeniePalnika: StanCzynnosci;
  sprawdzenieSyfonu: StanCzynnosci;
  inneCzynnosci: string;
  inneNieDotyczy: boolean;
  dataKolejnegoPrzegladu: string;
  kolejnyPrzegladNieDotyczy: boolean;
  uwagi: string;
  modelUrzadzenia: string;
  numerFabryczny: string;
  rodzajGazu: string;
  opisUslugi: string;
  uslugaNetto: string;
  uslugaBrutto: string;
  dojazdNetto: string;
  dojazdBrutto: string;
  materialyNetto: string;
  materialyBrutto: string;
  cisnienieGazuStatyczne: string;
  cisnienieWodyGrzewczej: string;
  cisnienieWstepneNaczynia: string;
  checklista: Record<KluczChecklisty, StanChecklisty>;
  wyborOswiadczenia: "" | "300" | "150";
};

const ZAKLADKI = [
  ["protokol", "Protokół"],
  ["rozliczenie", "Rozliczenie"],
  ["zalaczniki", "Załączniki"],
] as const;

type Zakladka = (typeof ZAKLADKI)[number][0];

function liczbaPola(wartosc: string) {
  const czysta = wartosc.trim().replace(",", ".");
  if (!czysta) {
    return undefined;
  }
  const liczba = Number(czysta);
  return Number.isFinite(liczba) ? liczba : undefined;
}

function polaRozszerzenia(formularz: FormularzProtokolu) {
  const tekstowe = {
    modelUrzadzenia: formularz.modelUrzadzenia.trim(),
    numerFabryczny: formularz.numerFabryczny.trim(),
    rodzajGazu: formularz.rodzajGazu.trim(),
    cisnienieGazuStatyczne: formularz.cisnienieGazuStatyczne.trim(),
    cisnienieWodyGrzewczej: formularz.cisnienieWodyGrzewczej.trim(),
    cisnienieWstepneNaczynia: formularz.cisnienieWstepneNaczynia.trim(),
  };
  const kwoty = {
    uslugaNetto: liczbaPola(formularz.uslugaNetto),
    uslugaBrutto: liczbaPola(formularz.uslugaBrutto),
    dojazdNetto: liczbaPola(formularz.dojazdNetto),
    dojazdBrutto: liczbaPola(formularz.dojazdBrutto),
    materialyNetto: liczbaPola(formularz.materialyNetto),
    materialyBrutto: liczbaPola(formularz.materialyBrutto),
  };
  const checklista: ChecklistaProtokolu = {};
  for (const [klucz, stan] of Object.entries(formularz.checklista) as Array<[KluczChecklisty, StanChecklisty]>) {
    if (stan) {
      checklista[klucz] = stan;
    }
  }

  return {
    ...(tekstowe.modelUrzadzenia ? { modelUrzadzenia: tekstowe.modelUrzadzenia } : {}),
    ...(tekstowe.numerFabryczny ? { numerFabryczny: tekstowe.numerFabryczny } : {}),
    ...(tekstowe.rodzajGazu ? { rodzajGazu: tekstowe.rodzajGazu } : {}),
    ...(tekstowe.cisnienieGazuStatyczne ? { cisnienieGazuStatyczne: tekstowe.cisnienieGazuStatyczne } : {}),
    ...(tekstowe.cisnienieWodyGrzewczej ? { cisnienieWodyGrzewczej: tekstowe.cisnienieWodyGrzewczej } : {}),
    ...(tekstowe.cisnienieWstepneNaczynia ? { cisnienieWstepneNaczynia: tekstowe.cisnienieWstepneNaczynia } : {}),
    ...(kwoty.uslugaNetto !== undefined ? { uslugaNetto: kwoty.uslugaNetto } : {}),
    ...(kwoty.uslugaBrutto !== undefined ? { uslugaBrutto: kwoty.uslugaBrutto } : {}),
    ...(kwoty.dojazdNetto !== undefined ? { dojazdNetto: kwoty.dojazdNetto } : {}),
    ...(kwoty.dojazdBrutto !== undefined ? { dojazdBrutto: kwoty.dojazdBrutto } : {}),
    ...(kwoty.materialyNetto !== undefined ? { materialyNetto: kwoty.materialyNetto } : {}),
    ...(kwoty.materialyBrutto !== undefined ? { materialyBrutto: kwoty.materialyBrutto } : {}),
    ...(Object.keys(checklista).length > 0 ? { checklista } : {}),
    ...(formularz.wyborOswiadczenia === "300" ? { powierzchniaDo300: true } : {}),
    ...(formularz.wyborOswiadczenia === "150" ? { powierzchniaDo150: true } : {}),
  };
}

function podzielNumery(tekst: string) {
  return tekst
    .split(/[,;\n]/)
    .map((numer) => numer.trim())
    .filter(Boolean);
}

function numeryZFormularza(formularz: FormularzProtokolu) {
  const numery = [...formularz.wybraneKotly, ...podzielNumery(formularz.numerKotla)]
    .map((numer) => numer.trim())
    .filter(Boolean);
  return numery.filter((numer, indeks) => numery.indexOf(numer) === indeks);
}

function wyborKotlow(zapisane: string, przypisane: string[]) {
  const znane = przypisane.map((numer) => numer.trim()).filter(Boolean);
  const czesci = podzielNumery(zapisane);
  return {
    wybrane: czesci.filter((numer) => znane.includes(numer)),
    reczne: czesci.filter((numer) => !znane.includes(numer)).join(", "),
  };
}

function numeryDoWyboru(numery: string[], zapisany: string) {
  return [...new Set([...numery, zapisany].map((numer) => numer.trim()).filter(Boolean))];
}

const klasaPola =
  "field mt-1.5";

function kwotaNaFormularz(wartosc: number | undefined) {
  return wartosc === undefined ? "" : String(wartosc).replace(".", ",");
}

function formularzZProtokolu(
  protokol: Protokol | undefined,
  nazwaKotla: string,
  numerKotla: string,
  numeryKotlow: string[],
): FormularzProtokolu {
  const checklista = pustaChecklista();
  if (!protokol) {
    const start =
      numerKotla ||
      (numeryKotlow.map((numer) => numer.trim()).filter(Boolean).length === 1
        ? (numeryKotlow.map((numer) => numer.trim()).find(Boolean) ?? "")
        : "");
    const wybor = wyborKotlow(start, numeryKotlow);
    return {
      nazwaRaportu: "",
      dataPrzegladu: dzis(),
      czynnosci: "przeglad",
      modelKotla: nazwaKotla,
      numerKotla: wybor.reczne,
      wybraneKotly: wybor.wybrane,
      mocNominalna: "",
      sterownik: "",
      zadanaTemperaturaGrzania: "",
      maksymalnaTemperaturaZasilania: "",
      status: "",
      wynikSzczelnosci: "",
      cisnienieCO: "",
      cisnienieCONieDotyczy: false,
      wynikLancucha: "",
      cisnienieNaczynia: "",
      cisnienieNaczyniaNieDotyczy: false,
      czyszczenieWymiennika: "",
      czyszczeniePalnika: "",
      sprawdzenieSyfonu: "",
      inneCzynnosci: "",
      inneNieDotyczy: false,
      dataKolejnegoPrzegladu: "",
      kolejnyPrzegladNieDotyczy: false,
      uwagi: "",
      modelUrzadzenia: "",
      numerFabryczny: "",
      rodzajGazu: "",
      opisUslugi: "",
      uslugaNetto: "",
      uslugaBrutto: "",
      dojazdNetto: "",
      dojazdBrutto: "",
      materialyNetto: "",
      materialyBrutto: "",
      cisnienieGazuStatyczne: "",
      cisnienieWodyGrzewczej: "",
      cisnienieWstepneNaczynia: "",
      checklista,
      wyborOswiadczenia: "",
    };
  }

  for (const [klucz, stan] of Object.entries(protokol.checklista ?? {})) {
    if (klucz in checklista && stan) {
      checklista[klucz as KluczChecklisty] = stan;
    }
  }

  const wybor = wyborKotlow(protokol.numerKotla || protokol.numerSeryjny || numerKotla, numeryKotlow);
  return {
    nazwaRaportu: protokol.nazwaRaportu,
    dataPrzegladu: protokol.dataWypelnienia || dzis(),
    czynnosci: protokol.czynnosci,
    modelKotla: protokol.modelKotla || protokol.typKotla || nazwaKotla,
    numerKotla: wybor.reczne,
    wybraneKotly: wybor.wybrane,
    mocNominalna: protokol.mocNominalna,
    sterownik: protokol.sterownik,
    zadanaTemperaturaGrzania: protokol.zadanaTemperaturaGrzania || protokol.grzanie,
    maksymalnaTemperaturaZasilania: protokol.maksymalnaTemperaturaZasilania,
    status: protokol.status,
    wynikSzczelnosci: protokol.wynikSzczelnosci || "",
    cisnienieCO: protokol.cisnienieCO || "",
    cisnienieCONieDotyczy: Boolean(protokol.cisnienieCONieDotyczy),
    wynikLancucha: protokol.wynikLancucha || "",
    cisnienieNaczynia: protokol.cisnienieNaczynia || "",
    cisnienieNaczyniaNieDotyczy: Boolean(protokol.cisnienieNaczyniaNieDotyczy),
    czyszczenieWymiennika: stanCzynnosci(protokol.czyszczenieWymiennika),
    czyszczeniePalnika: stanCzynnosci(protokol.czyszczeniePalnika),
    sprawdzenieSyfonu: stanCzynnosci(protokol.sprawdzenieSyfonu),
    inneCzynnosci: protokol.inneCzynnosci || "",
    inneNieDotyczy: Boolean(protokol.inneNieDotyczy),
    dataKolejnegoPrzegladu: protokol.dataKolejnegoPrzegladu || "",
    kolejnyPrzegladNieDotyczy: Boolean(protokol.kolejnyPrzegladNieDotyczy),
    uwagi: protokol.uwagi || "",
    modelUrzadzenia: protokol.modelUrzadzenia || "",
    numerFabryczny: protokol.numerFabryczny || "",
    rodzajGazu: protokol.rodzajGazu || "",
    opisUslugi: protokol.opisUslugi || "",
    uslugaNetto: kwotaNaFormularz(protokol.uslugaNetto),
    uslugaBrutto: kwotaNaFormularz(protokol.uslugaBrutto),
    dojazdNetto: kwotaNaFormularz(protokol.dojazdNetto),
    dojazdBrutto: kwotaNaFormularz(protokol.dojazdBrutto),
    materialyNetto: kwotaNaFormularz(protokol.materialyNetto),
    materialyBrutto: kwotaNaFormularz(protokol.materialyBrutto),
    cisnienieGazuStatyczne: protokol.cisnienieGazuStatyczne || "",
    cisnienieWodyGrzewczej: protokol.cisnienieWodyGrzewczej || "",
    cisnienieWstepneNaczynia: protokol.cisnienieWstepneNaczynia || "",
    checklista,
    wyborOswiadczenia: protokol.powierzchniaDo300 ? "300" : protokol.powierzchniaDo150 ? "150" : "",
  };
}

function dzis() {
  const teraz = new Date();
  const miesiac = String(teraz.getMonth() + 1).padStart(2, "0");
  const dzien = String(teraz.getDate()).padStart(2, "0");
  return `${teraz.getFullYear()}-${miesiac}-${dzien}`;
}

function komunikatBledu(error: unknown) {
  if (error instanceof FirebaseError && error.code === "permission-denied") {
    return "Firestore odrzuciło zapis protokołu. W regułach kolekcji klienci zezwól na edycję dokumentów.";
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "Nie udało się zapisać protokołu.";
}

type ZdjecieFormularza = {
  src: string;
  podpis: string;
};

const LIMIT_ZDJECIA = 10;

function rysujNaPlotnie(zrodlo: CanvasImageSource, szerokoscZrodla: number, wysokoscZrodla: number) {
  const maks = 900;
  const skala = Math.min(1, maks / Math.max(szerokoscZrodla, wysokoscZrodla));
  const szerokosc = Math.max(1, Math.round(szerokoscZrodla * skala));
  const wysokosc = Math.max(1, Math.round(wysokoscZrodla * skala));
  const plotno = document.createElement("canvas");
  plotno.width = szerokosc;
  plotno.height = wysokosc;
  const kontekst = plotno.getContext("2d");
  if (!kontekst) {
    throw new Error("Nie udało się przygotować zdjęcia.");
  }
  kontekst.fillStyle = "#ffffff";
  kontekst.fillRect(0, 0, szerokosc, wysokosc);
  kontekst.drawImage(zrodlo, 0, 0, szerokosc, wysokosc);
  return plotno.toDataURL("image/jpeg", 0.55);
}

function wymiaryPrzezObraz(plik: Blob) {
  return new Promise<string>((resolve, reject) => {
    const adres = URL.createObjectURL(plik);
    const obraz = new Image();
    obraz.onload = () => {
      try {
        resolve(rysujNaPlotnie(obraz, obraz.naturalWidth, obraz.naturalHeight));
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(adres);
      }
    };
    obraz.onerror = () => {
      URL.revokeObjectURL(adres);
      reject(new Error("Nie udało się odczytać zdjęcia."));
    };
    obraz.src = adres;
  });
}

async function kompresujZdjecie(plik: File) {
  try {
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(plik, { imageOrientation: "from-image" });
      try {
        return rysujNaPlotnie(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    }
  } catch {
    // HEIC z iPhone'a często nie przechodzi przez canvas. Wtedy konwersja niżej.
  }

  try {
    return await wymiaryPrzezObraz(plik);
  } catch {
    const heic2any = (await import("heic2any")).default;
    const wynik = await heic2any({ blob: plik, toType: "image/jpeg", quality: 0.55 });
    const jpeg = Array.isArray(wynik) ? wynik[0] : wynik;
    return wymiaryPrzezObraz(jpeg);
  }
}

function Pole({
  etykieta,
  wymagane = true,
  children,
}: {
  etykieta: string;
  wymagane?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {etykieta}
      {wymagane ? null : <span className="font-normal text-slate-400"> (opcjonalnie)</span>}
      {children}
    </label>
  );
}

function zapisCzynnosci(stan: StanCzynnosci): boolean | "nie_dotyczy" {
  if (stan === "wykonano") {
    return true;
  }
  if (stan === "nie_dotyczy") {
    return "nie_dotyczy";
  }
  return false;
}

function CzynnoscPole({
  etykieta,
  stan,
  onChange,
}: {
  etykieta: string;
  stan: StanCzynnosci;
  onChange: (stan: StanCzynnosci) => void;
}) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800">
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={stan === "wykonano"}
          onChange={(event) => onChange(event.target.checked ? "wykonano" : "")}
        />
        {etykieta}
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={stan === "nie_dotyczy"}
          onChange={(event) => onChange(event.target.checked ? "nie_dotyczy" : "")}
        />
        Nie dotyczy
      </label>
    </div>
  );
}

const OPCJE_WYNIKU = [
  { wartosc: "pozytywny", etykieta: "Pozytywny" },
  { wartosc: "negatywny", etykieta: "Negatywny" },
  { wartosc: "nie_dotyczy", etykieta: "Nie dotyczy" },
] as const;

function WynikKontroliPole({
  etykieta,
  wartosc,
  onChange,
}: {
  etykieta: string;
  wartosc: WynikKontroli;
  onChange: (wartosc: WynikKontroli) => void;
}) {
  return (
    <fieldset className="rounded-lg border border-slate-200 px-3 py-2">
      <legend className="px-1 text-sm font-medium text-slate-700">{etykieta}</legend>
      <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2">
        {OPCJE_WYNIKU.map((opcja) => (
          <label key={opcja.wartosc} className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
            <input
              type="checkbox"
              checked={wartosc === opcja.wartosc}
              onChange={(event) => onChange(event.target.checked ? opcja.wartosc : "")}
            />
            {opcja.etykieta}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const grupyChecklistyWProtokole = [
  {
    tytul: "Pomieszczenie",
    pola: [
      ["kontrolaWentylacji", "Kontrola wentylacji"],
      ["stanZapylenia", "Stan zapylenia"],
    ],
  },
  {
    tytul: "Instalacje",
    pola: [
      ["filtrGazu", "Filtr gazu"],
      ["filtrZimnejWody", "Filtr zimnej wody"],
      ["filtrNaPowrocie", "Filtr na powrocie"],
      ["odplywKondensatu", "Odpływ kondensatu"],
    ],
  },
  {
    tytul: "Strona wodna",
    pola: [
      ["inspekcjaNieszczelnosci", "Inspekcja nieszczelności"],
      ["plukanieWymiennikaSpaliny", "Płukanie wymiennika spaliny-woda"],
      ["plukanieWymiennikaCwu", "Płukanie wymiennika CWU"],
      ["zaworPrzelaczny", "Zawór przełączny CO-CWU"],
      ["czujnikTempKotla", "Czujnik temp. kotła"],
      ["czujnikTempCwu", "Czujnik temp. CWU"],
      ["zaworBezpieczenstwa", "Zawór bezpieczeństwa"],
    ],
  },
  {
    tytul: "Strona spalinowa",
    pola: [
      ["elektroda", "Elektroda zapłonowa/jonizacyjna"],
      ["izolacjeTermiczne", "Izolacje termiczne"],
      ["zabezpieczeniePrzeplywu", "Zabezpieczenia przed przepływem zwrotnym"],
      ["czyszczenieWentylatora", "Czyszczenie wentylatora"],
      ["analizaSpalin", "Analiza spalin"],
      ["szczelnoscKomina", "Badanie szczelności komina"],
      ["czujnikTempSpalin", "Czujnik temp. spalin"],
    ],
  },
  {
    tytul: "Regulator",
    pola: [
      ["historiaUsterek", "Historia usterek"],
      ["testPrzekaznikow", "Test przekaźników"],
      ["testRealizacjiTemp", "Test realizacji temp. CO i CWU"],
      ["testZabezpieczenTermicznych", "Test zabezpieczeń termicznych"],
      ["przylaczaElektryczne", "Przyłącza elektryczne"],
    ],
  },
] as const satisfies readonly {
  readonly tytul: string;
  readonly pola: readonly (readonly [KluczChecklisty, string])[];
}[];

export function AddProtocolForm({
  klientId,
  imieNazwisko,
  numerKotla = "",
  numeryKotlow = [],
  nazwaKotla = "",
  numeryProtokolow = [],
  protokol,
  onClose,
}: AddProtocolFormProps) {
  const edycja = Boolean(protokol?.id);
  const kotlyKlienta = numeryDoWyboru(numeryKotlow, "");
  const [formularz, setFormularz] = useState<FormularzProtokolu>(() =>
    formularzZProtokolu(protokol, nazwaKotla, numerKotla, numeryKotlow),
  );
  const [zakladka, setZakladka] = useState<Zakladka>("protokol");
  const [wlasnyGaz, setWlasnyGaz] = useState(() => {
    const gaz = protokol?.rodzajGazu?.trim() ?? "";
    return Boolean(gaz) && !(RODZAJE_GAZU as readonly string[]).includes(gaz);
  });

  const [zdjecia, setZdjecia] = useState<ZdjecieFormularza[]>(() =>
    (protokol?.zdjecia ?? []).map((src, indeks) => ({ src, podpis: protokol?.podpisyZdjec?.[indeks] ?? "" })),
  );
  const [zalacznikPdf, setZalacznikPdf] = useState(protokol?.zalacznikPdf ?? "");
  const [nazwaZalacznika, setNazwaZalacznika] = useState(protokol?.maZalacznikPdf ? "Dotychczasowy załącznik PDF" : "");
  const [podpisKlienta, setPodpisKlienta] = useState(protokol?.podpisKlienta ?? "");
  const [podpisSerwisanta, setPodpisSerwisanta] = useState(protokol?.podpisSerwisanta ?? "");
  const [przetwarzamZdjecie, setPrzetwarzamZdjecie] = useState(false);
  const [zapisuje, setZapisuje] = useState(false);
  const [blad, setBlad] = useState("");
  const [brakSieci, setBrakSieci] = useState(false);
  const [kopiaZapisana, setKopiaZapisana] = useState(false);
  const [zapisanoWAplikacji, setZapisanoWAplikacji] = useState(false);
  const numerProtokolu =
    edycja && protokol?.numerProtokolu
      ? protokol.numerProtokolu
      : nastepnyNumerProtokolu(formularz.dataPrzegladu, numeryProtokolow);

  useEffect(() => {
    const aktualizuj = () => setBrakSieci(navigator.onLine === false);
    aktualizuj();
    window.addEventListener("online", aktualizuj);
    window.addEventListener("offline", aktualizuj);
    return () => {
      window.removeEventListener("online", aktualizuj);
      window.removeEventListener("offline", aktualizuj);
    };
  }, []);

  function zmienPole<K extends keyof FormularzProtokolu>(name: K, value: FormularzProtokolu[K]) {
    setFormularz((aktualny) => ({ ...aktualny, [name]: value }));
  }

  async function zapiszKopieNaTelefonie() {
    setBlad("");
    try {
      await zapiszKopieProtokoluNaTelefonie({
        imieNazwisko,
        numerProtokolu,
        nazwaRaportu: formularz.nazwaRaportu,
        dataPrzegladu: formularz.dataPrzegladu,
        czynnosci: formularz.czynnosci,
        modelKotla: formularz.modelKotla,
        numerKotla: numeryZFormularza(formularz).join(", "),
        mocNominalna: formularz.mocNominalna,
        sterownik: formularz.sterownik,
        zadanaTemperaturaGrzania: formularz.zadanaTemperaturaGrzania,
        maksymalnaTemperaturaZasilania: formularz.maksymalnaTemperaturaZasilania,
        status: formularz.status,
        wynikSzczelnosci: formularz.wynikSzczelnosci,
        cisnienieCO: formularz.cisnienieCONieDotyczy ? "" : formularz.cisnienieCO,
        cisnienieCONieDotyczy: formularz.cisnienieCONieDotyczy,
        wynikLancucha: formularz.wynikLancucha,
        cisnienieNaczynia: formularz.cisnienieNaczyniaNieDotyczy ? "" : formularz.cisnienieNaczynia,
        cisnienieNaczyniaNieDotyczy: formularz.cisnienieNaczyniaNieDotyczy,
        czyszczenieWymiennika: formularz.czyszczenieWymiennika,
        czyszczeniePalnika: formularz.czyszczeniePalnika,
        sprawdzenieSyfonu: formularz.sprawdzenieSyfonu,
        inneCzynnosci: formularz.inneNieDotyczy ? "" : formularz.inneCzynnosci,
        inneNieDotyczy: formularz.inneNieDotyczy,
        dataKolejnegoPrzegladu: formularz.kolejnyPrzegladNieDotyczy ? "" : formularz.dataKolejnegoPrzegladu,
        kolejnyPrzegladNieDotyczy: formularz.kolejnyPrzegladNieDotyczy,
        uwagi: formularz.uwagi,
        zdjecia,
        podpisKlienta,
        podpisSerwisanta,
        nazwaZalacznika,
        ...polaRozszerzenia(formularz),
      });
      setKopiaZapisana(true);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setBlad("Nie udało się zapisać kopii protokołu na telefonie.");
    }
  }

  async function handleZdjecia(event: ChangeEvent<HTMLInputElement>) {
    const pliki = [...(event.target.files ?? [])];
    event.target.value = "";
    if (pliki.length === 0) {
      return;
    }

    const wolne = LIMIT_ZDJECIA - zdjecia.length;
    if (wolne <= 0) {
      setBlad("Można dodać najwyżej 10 zdjęć.");
      return;
    }

    const wybrane = pliki.slice(0, wolne);
    setPrzetwarzamZdjecie(true);
    setBlad("");
    try {
      const nowe: ZdjecieFormularza[] = [];
      for (const plik of wybrane) {
        nowe.push({ src: await kompresujZdjecie(plik), podpis: "" });
      }
      setZdjecia((aktualne) => [...aktualne, ...nowe].slice(0, LIMIT_ZDJECIA));
      if (pliki.length > wolne) {
        setBlad(`Wybrano za dużo plików. Dodano ${wybrane.length}, limit to 10 zdjęć.`);
      }
    } catch {
      setBlad("Nie udało się odczytać zdjęcia. Wybierz JPEG, PNG albo HEIC z iPhone’a.");
    } finally {
      setPrzetwarzamZdjecie(false);
    }
  }

  async function handleZalacznik(event: ChangeEvent<HTMLInputElement>) {
    const plik = event.target.files?.[0];
    event.target.value = "";
    if (!plik) {
      return;
    }
    const toPdf = plik.type === "application/pdf" || plik.name.toLowerCase().endsWith(".pdf");
    if (!toPdf) {
      setBlad("Załącznik musi być plikiem PDF.");
      return;
    }
    if (plik.size > 700_000) {
      setBlad("Załącznik PDF jest za duży. Maksymalny rozmiar to 700 KB.");
      return;
    }

    setBlad("");
    try {
      const dane = await plik.arrayBuffer();
      const naglowek = new TextDecoder().decode(dane.slice(0, 5));
      if (!naglowek.startsWith("%PDF")) {
        setBlad("Wybrany plik nie jest dokumentem PDF.");
        return;
      }
      const base64 = btoa(new Uint8Array(dane).reduce((wynik, bajt) => wynik + String.fromCharCode(bajt), ""));
      setZalacznikPdf(`data:application/pdf;base64,${base64}`);
      setNazwaZalacznika(plik.name);
    } catch {
      setBlad("Nie udało się odczytać załącznika PDF.");
    }
  }

  async function zapiszProtokol(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBlad("");

    const db = getDb();
    if (!db) {
      setBlad("Firebase nie jest skonfigurowany.");
      return;
    }

    const unikalne = numeryZFormularza(formularz);
    if (kotlyKlienta.length > 0 && unikalne.length === 0) {
      setZakladka("protokol");
      setBlad("Zaznacz kotły do tego protokołu. Można wybrać jeden, kilka albo wszystkie.");
      return;
    }

    setZapisuje(true);
    const model = formularz.modelKotla.trim();
    const numer = unikalne.join(", ");
    const temperatura = formularz.zadanaTemperaturaGrzania.trim();
    const protokolId = protokol?.id ?? crypto.randomUUID();

    try {
      const wybraneZdjecia = zdjecia.slice(0, LIMIT_ZDJECIA);
      const maNowyPdf = zalacznikPdf.startsWith("data:application/pdf");
      const zachowanyPdf = !maNowyPdf && /^https?:\/\//i.test(zalacznikPdf) ? zalacznikPdf : "";
      const maZalacznikDoWyslania = maNowyPdf;
      let adresyZdjec: string[] = [];
      let adresPdf = zachowanyPdf;
      // Bez internetu (albo przy zerwanym połączeniu) zdjęcia czekają w telefonie, a protokół zapisuje się od razu.
      let plikiOczekuja = false;

      if (wybraneZdjecia.length > 0 || maZalacznikDoWyslania) {
        if (telefonBezSieci()) {
          plikiOczekuja = true;
        } else {
          try {
            for (let indeks = 0; indeks < wybraneZdjecia.length; indeks += 1) {
              adresyZdjec.push(
                await zapiszPlikWStorage(klientId, protokolId, `zdjecie-${indeks + 1}`, wybraneZdjecia[indeks].src),
              );
            }
            adresPdf = maZalacznikDoWyslania
              ? await zapiszPlikWStorage(klientId, protokolId, "zalacznik.pdf", zalacznikPdf)
              : zachowanyPdf;
          } catch (error) {
            if (czyBladTrwaly(error)) {
              throw error;
            }
            adresyZdjec = [];
            adresPdf = zachowanyPdf;
            plikiOczekuja = true;
          }
        }

        if (plikiOczekuja) {
          await dodajDoKolejki({
            id: protokolId,
            klientId,
            zdjecia: wybraneZdjecia.map((zdjecie) => ({ src: zdjecie.src, podpis: zdjecie.podpis })),
            zalacznikPdf: maZalacznikDoWyslania ? zalacznikPdf : "",
          });
        }
      }

      const zapisanoNaSerwerze = await zapiszBezCzekania(
        setDoc(doc(db, KOLEKCJE.klienci, klientId, "protokoly", protokolId), {
        id: protokolId,
        nazwaRaportu: formularz.nazwaRaportu.trim(),
        czynnosci: formularz.czynnosci,
        status: formularz.status.trim(),
        typKotla: model,
        mocNominalna: formularz.mocNominalna.trim(),
        sterownik: formularz.sterownik.trim(),
        numerSeryjny: numer,
        grzanie: temperatura,
        maksymalnaTemperaturaZasilania: formularz.maksymalnaTemperaturaZasilania.trim(),
        dataWypelnienia: formularz.dataPrzegladu,
        czasUtworzenia: protokol?.czasUtworzenia ?? Date.now(),
        numerProtokolu,
        modelKotla: model,
        numerKotla: numer,
        ...(unikalne.length > 0 ? { numeryKotlow: unikalne } : {}),
        zadanaTemperaturaGrzania: temperatura,
        szczelnoscGazowa: formularz.wynikSzczelnosci === "pozytywny",
        wynikSzczelnosci: formularz.wynikSzczelnosci,
        cisnienieCO: formularz.cisnienieCONieDotyczy ? "" : formularz.cisnienieCO.trim(),
        cisnienieCONieDotyczy: formularz.cisnienieCONieDotyczy,
        zaworKociol: formularz.wynikSzczelnosci === "pozytywny",
        wynikLancucha: formularz.wynikLancucha,
        cisnienieNaczynia: formularz.cisnienieNaczyniaNieDotyczy ? "" : formularz.cisnienieNaczynia.trim(),
        cisnienieNaczyniaNieDotyczy: formularz.cisnienieNaczyniaNieDotyczy,
        czyszczenieWymiennika: zapisCzynnosci(formularz.czyszczenieWymiennika),
        czyszczeniePalnika: zapisCzynnosci(formularz.czyszczeniePalnika),
        sprawdzenieSyfonu: zapisCzynnosci(formularz.sprawdzenieSyfonu),
        inneCzynnosci: formularz.inneNieDotyczy ? "" : formularz.inneCzynnosci.trim(),
        inneNieDotyczy: formularz.inneNieDotyczy,
        dataKolejnegoPrzegladu: formularz.kolejnyPrzegladNieDotyczy ? "" : formularz.dataKolejnegoPrzegladu,
        kolejnyPrzegladNieDotyczy: formularz.kolejnyPrzegladNieDotyczy,
        uwagi: formularz.uwagi.trim(),
        zdjecia: adresyZdjec,
        podpisyZdjec: plikiOczekuja ? [] : wybraneZdjecia.map((zdjecie) => zdjecie.podpis.trim()),
        ...(plikiOczekuja ? { oczekujacePliki: true } : {}),
        ...(podpisKlienta ? { podpisKlienta } : {}),
        ...(podpisSerwisanta ? { podpisSerwisanta } : {}),
        maZalacznikPdf: Boolean(adresPdf),
        ...(adresPdf ? { zalacznikPdf: adresPdf } : {}),
        ...polaRozszerzenia(formularz),
        }),
      );
      const zapisanoDatePrzegladu =
        formularz.czynnosci === "przeglad" && formularz.dataPrzegladu
          ? await zapiszBezCzekania(
              updateDoc(doc(db, KOLEKCJE.klienci, klientId), {
                dataOstatniegoPrzegladu: formularz.dataPrzegladu,
              }),
            )
          : true;
      if (plikiOczekuja) {
        void przetworzKolejkePlikow();
      }
      if (!zapisanoNaSerwerze || !zapisanoDatePrzegladu || plikiOczekuja || telefonBezSieci()) {
        setZapisanoWAplikacji(true);
        return;
      }
      onClose();
    } catch (error) {
      setBlad(komunikatBledu(error));
    } finally {
      setZapisuje(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/50 p-4">
      <form
        onSubmit={zapiszProtokol}
        className="card mx-auto my-4 w-full max-w-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{edycja ? "Edytuj protokół" : "Dodaj protokół"}</h2>
            <p className="mt-1 text-sm text-slate-600">{imieNazwisko}</p>
            {edycja ? (
              <p className="mt-1 text-sm text-slate-600">
                Zapis zastąpi dotychczasową wersję. Potem można ją wysłać przyciskiem „Wyślij na e-mail”.
              </p>
            ) : kotlyKlienta.length > 0 ? (
              <p className="mt-1 text-sm text-slate-600">
                Zaznacz kotły, których dotyczy ten protokół. Można wybrać jeden, kilka albo wszystkie.
              </p>
            ) : null}
            <p className="mt-1 text-sm font-medium text-slate-800">
              Nr protokołu: {numerProtokolu}
            </p>
          </div>
          <button type="button" onClick={onClose} className="btn btn-outline">
            Zamknij
          </button>
        </div>

        <div className="mt-6 grid gap-4">
          <Pole etykieta="Nazwa raportu">
            <input
              value={formularz.nazwaRaportu}
              onChange={(event) => zmienPole("nazwaRaportu", event.target.value)}
              className={klasaPola}
              placeholder="np. Przegląd roczny"
            />
          </Pole>
          <Pole etykieta="Data przeglądu">
            <input
              type="date"
              value={formularz.dataPrzegladu}
              onChange={(event) => zmienPole("dataPrzegladu", event.target.value)}
              className={klasaPola}
            />
          </Pole>
        </div>

        <fieldset className="mt-4">
          <legend className="text-sm font-medium text-slate-700">Przegląd okresowy / awaria</legend>
          <div className="mt-2 flex gap-3">
            {(Object.keys(ETYKIETY_CZYNNOSCI) as CzynnoscProtokolu[]).map((wartosc) => (
              <label
                key={wartosc}
                className="flex min-h-11 flex-1 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
              >
                <input
                  type="radio"
                  name="czynnosci"
                  value={wartosc}
                  checked={formularz.czynnosci === wartosc}
                  onChange={() => zmienPole("czynnosci", wartosc)}
                />
                {ETYKIETY_CZYNNOSCI[wartosc]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mt-6 flex gap-1 overflow-x-auto border-b border-slate-200 pb-px">
          {ZAKLADKI.map(([wartosc, etykieta]) => (
            <button
              key={wartosc}
              type="button"
              onClick={() => setZakladka(wartosc)}
              className={`shrink-0 rounded-t-lg px-3 py-2 text-sm font-medium ${
                zakladka === wartosc ? "bg-navy text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {etykieta}
            </button>
          ))}
        </div>

        {zakladka === "protokol" ? (
        <>
        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">
          1. Identyfikacja i ustawienia urządzenia
        </h3>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <Pole etykieta="Model kotła">
            <input value={formularz.modelKotla} onChange={(event) => zmienPole("modelKotla", event.target.value)} className={klasaPola} />
          </Pole>

          <div className="block text-sm font-medium text-slate-700">
            Kotły w protokole
            {kotlyKlienta.length > 0 ? (
              <div className="mt-1.5 space-y-2">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="text-xs font-medium text-slate-600 underline"
                    onClick={() => zmienPole("wybraneKotly", kotlyKlienta)}
                  >
                    Zaznacz wszystkie
                  </button>
                  <button
                    type="button"
                    className="text-xs font-medium text-slate-600 underline"
                    onClick={() => zmienPole("wybraneKotly", [])}
                  >
                    Wyczyść
                  </button>
                </div>
                {kotlyKlienta.map((nr) => (
                  <label key={nr} className="flex min-h-11 items-center gap-2 text-sm font-normal text-slate-800">
                    <input
                      type="checkbox"
                      checked={formularz.wybraneKotly.includes(nr)}
                      onChange={() =>
                        zmienPole(
                          "wybraneKotly",
                          formularz.wybraneKotly.includes(nr)
                            ? formularz.wybraneKotly.filter((numer) => numer !== nr)
                            : [...formularz.wybraneKotly, nr],
                        )
                      }
                    />
                    {nr}
                  </label>
                ))}
              </div>
            ) : null}
            <input
              value={formularz.numerKotla}
              onChange={(event) => zmienPole("numerKotla", event.target.value)}
              className={kotlyKlienta.length > 0 ? `${klasaPola} mt-2` : klasaPola}
              placeholder={kotlyKlienta.length > 0 ? "Dodatkowy numer, jeśli nie ma go na liście" : "Wpisz numer kotła"}
            />
          </div>

          <Pole etykieta="Moc nominalna">
            <input
              value={formularz.mocNominalna}
              onChange={(event) => zmienPole("mocNominalna", event.target.value)}
              className={klasaPola}
              placeholder="460 kW"
            />
          </Pole>
          <Pole etykieta="Typ sterownika">
            <input
              value={formularz.sterownik}
              onChange={(event) => zmienPole("sterownik", event.target.value)}
              className={klasaPola}
              placeholder="brak"
            />
          </Pole>
          <Pole etykieta="Zadana temp. grzania">
            <input
              value={formularz.zadanaTemperaturaGrzania}
              onChange={(event) => zmienPole("zadanaTemperaturaGrzania", event.target.value)}
              className={klasaPola}
              placeholder="25"
            />
          </Pole>
          <Pole etykieta="Maks. temp. zasilania">
            <input
              value={formularz.maksymalnaTemperaturaZasilania}
              onChange={(event) => zmienPole("maksymalnaTemperaturaZasilania", event.target.value)}
              className={klasaPola}
              placeholder="25"
            />
          </Pole>
          <Pole etykieta="Status urządzenia">
            <input
              value={formularz.status}
              onChange={(event) => zmienPole("status", event.target.value)}
              className={klasaPola}
              placeholder="ERROR / Usterka"
            />
          </Pole>
          <Pole etykieta="Rodzaj gazu" wymagane={false}>
            <select
              value={wlasnyGaz ? "inny" : formularz.rodzajGazu}
              onChange={(event) => {
                const wybrany = event.target.value;
                if (wybrany === "inny") {
                  setWlasnyGaz(true);
                  if ((RODZAJE_GAZU as readonly string[]).includes(formularz.rodzajGazu)) {
                    zmienPole("rodzajGazu", "");
                  }
                  return;
                }
                setWlasnyGaz(false);
                zmienPole("rodzajGazu", wybrany);
              }}
              className={klasaPola}
            >
              <option value="">Wybierz...</option>
              {RODZAJE_GAZU.map((gaz) => (
                <option key={gaz} value={gaz}>
                  {gaz}
                </option>
              ))}
              <option value="inny">Inny</option>
            </select>
            {wlasnyGaz ? (
              <input
                value={formularz.rodzajGazu}
                onChange={(event) => zmienPole("rodzajGazu", event.target.value)}
                className={`${klasaPola} mt-2`}
                placeholder="Wpisz rodzaj gazu, np. GZ50"
              />
            ) : null}
          </Pole>
        </div>

        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">
          2. Test bezpieczeństwa i szczelności
        </h3>
        <div className="mt-3 grid gap-4">
          <WynikKontroliPole
            etykieta="Szczelność instalacji gazowej (zawór-kocioł)"
            wartosc={formularz.wynikSzczelnosci}
            onChange={(wartosc) => zmienPole("wynikSzczelnosci", wartosc)}
          />
          <Pole etykieta="Ciśnienie w instalacji C.O. (bar)" wymagane={false}>
            <input
              value={formularz.cisnienieCONieDotyczy ? "" : formularz.cisnienieCO}
              disabled={formularz.cisnienieCONieDotyczy}
              onChange={(event) => {
                zmienPole("cisnienieCO", event.target.value);
                zmienPole("cisnienieCONieDotyczy", false);
              }}
              className={klasaPola}
            />
            <span className="mt-2 flex min-h-11 items-center gap-2 text-sm font-normal text-slate-800">
              <input
                type="checkbox"
                checked={formularz.cisnienieCONieDotyczy}
                onChange={(event) => {
                  zmienPole("cisnienieCONieDotyczy", event.target.checked);
                  if (event.target.checked) {
                    zmienPole("cisnienieCO", "");
                  }
                }}
              />
              Nie dotyczy
            </span>
          </Pole>
          <WynikKontroliPole
            etykieta="Test łańcucha zabezpieczeń"
            wartosc={formularz.wynikLancucha}
            onChange={(wartosc) => zmienPole("wynikLancucha", wartosc)}
          />
          <Pole etykieta="Ciśnienie wstępne w naczyniu wzbiorczym (bar)" wymagane={false}>
            <input
              value={formularz.cisnienieNaczyniaNieDotyczy ? "" : formularz.cisnienieNaczynia}
              disabled={formularz.cisnienieNaczyniaNieDotyczy}
              onChange={(event) => {
                zmienPole("cisnienieNaczynia", event.target.value);
                zmienPole("cisnienieNaczyniaNieDotyczy", false);
              }}
              className={klasaPola}
            />
            <span className="mt-2 flex min-h-11 items-center gap-2 text-sm font-normal text-slate-800">
              <input
                type="checkbox"
                checked={formularz.cisnienieNaczyniaNieDotyczy}
                onChange={(event) => {
                  zmienPole("cisnienieNaczyniaNieDotyczy", event.target.checked);
                  if (event.target.checked) {
                    zmienPole("cisnienieNaczynia", "");
                  }
                }}
              />
              Nie dotyczy
            </span>
          </Pole>
          <Pole etykieta="Ciśnienie gazu statycznego / na przyłączu (mbar)" wymagane={false}>
            <input
              value={formularz.cisnienieGazuStatyczne}
              onChange={(event) => zmienPole("cisnienieGazuStatyczne", event.target.value)}
              className={klasaPola}
            />
          </Pole>
          {grupyChecklistyWProtokole.map((grupa) => (
            <div key={grupa.tytul} className="grid gap-2 rounded-lg border border-slate-200 p-3">
              <p className="text-sm font-semibold text-slate-800">{grupa.tytul}</p>
              {grupa.pola.map(([klucz, etykieta]) => (
                <label key={klucz} className="grid gap-1 text-sm text-slate-700 sm:grid-cols-[1fr_12rem] sm:items-center">
                  <span>{etykieta}</span>
                  <select
                    value={formularz.checklista[klucz]}
                    onChange={(event) =>
                      setFormularz((aktualny) => ({
                        ...aktualny,
                        checklista: { ...aktualny.checklista, [klucz]: event.target.value as StanChecklisty },
                      }))
                    }
                    className={klasaPola}
                  >
                    <option value="">—</option>
                    <option value="wykonano">Wykonano</option>
                    <option value="brak">Brak</option>
                    <option value="wymieniono">Wymieniono</option>
                    <option value="nie_dotyczy">Nie dotyczy</option>
                  </select>
                </label>
              ))}
            </div>
          ))}
        </div>

        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">
          3. Lista kontrolna wykonanych czynności
        </h3>
        <div className="mt-3 grid gap-3">
          <CzynnoscPole
            etykieta="Czyszczenie wymiennika ciepła"
            stan={formularz.czyszczenieWymiennika}
            onChange={(stan) => zmienPole("czyszczenieWymiennika", stan)}
          />
          <CzynnoscPole
            etykieta="Czyszczenie palnika i elektrod"
            stan={formularz.czyszczeniePalnika}
            onChange={(stan) => zmienPole("czyszczeniePalnika", stan)}
          />
          <CzynnoscPole
            etykieta="Sprawdzenie syfonu kondensatu"
            stan={formularz.sprawdzenieSyfonu}
            onChange={(stan) => zmienPole("sprawdzenieSyfonu", stan)}
          />
          <Pole etykieta="Inne" wymagane={false}>
            <input
              value={formularz.inneNieDotyczy ? "" : formularz.inneCzynnosci}
              disabled={formularz.inneNieDotyczy}
              onChange={(event) => {
                zmienPole("inneCzynnosci", event.target.value);
                zmienPole("inneNieDotyczy", false);
              }}
              className={klasaPola}
            />
            <span className="mt-2 flex min-h-11 items-center gap-2 text-sm font-normal text-slate-800">
              <input
                type="checkbox"
                checked={formularz.inneNieDotyczy}
                onChange={(event) => {
                  zmienPole("inneNieDotyczy", event.target.checked);
                  if (event.target.checked) {
                    zmienPole("inneCzynnosci", "");
                  }
                }}
              />
              Nie dotyczy
            </span>
          </Pole>
          <Pole etykieta="Data kolejnego przeglądu" wymagane={false}>
            <input
              type="date"
              value={formularz.kolejnyPrzegladNieDotyczy ? "" : formularz.dataKolejnegoPrzegladu}
              disabled={formularz.kolejnyPrzegladNieDotyczy}
              onChange={(event) => {
                zmienPole("dataKolejnegoPrzegladu", event.target.value);
                zmienPole("kolejnyPrzegladNieDotyczy", false);
              }}
              className={klasaPola}
            />
            <span className="mt-2 flex min-h-11 items-center gap-2 text-sm font-normal text-slate-800">
              <input
                type="checkbox"
                checked={formularz.kolejnyPrzegladNieDotyczy}
                onChange={(event) => {
                  zmienPole("kolejnyPrzegladNieDotyczy", event.target.checked);
                  if (event.target.checked) {
                    zmienPole("dataKolejnegoPrzegladu", "");
                  }
                }}
              />
              Nie dotyczy
            </span>
            <button
              type="button"
              className="mt-1 text-xs font-medium text-slate-600 underline disabled:text-slate-300"
              disabled={!formularz.dataKolejnegoPrzegladu && !formularz.kolejnyPrzegladNieDotyczy}
              onClick={() => {
                zmienPole("dataKolejnegoPrzegladu", "");
                zmienPole("kolejnyPrzegladNieDotyczy", false);
              }}
            >
              Wyzeruj datę
            </button>
          </Pole>
        </div>

        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">
          4. Uwagi serwisanta i zdiagnozowane usterki
        </h3>
        <textarea value={formularz.uwagi} onChange={(event) => zmienPole("uwagi", event.target.value)} rows={5} className={`${klasaPola} mt-3`} />
        </>
        ) : null}

        {zakladka === "rozliczenie" ? (
          <div className="mt-6 grid gap-4">
            <h3 className="text-sm font-semibold tracking-wide text-slate-900 uppercase">Rozliczenie</h3>
            {(
              [
                ["Usługa", "uslugaNetto", "uslugaBrutto"],
                ["Dojazd", "dojazdNetto", "dojazdBrutto"],
                ["Części/Materiały", "materialyNetto", "materialyBrutto"],
              ] as const
            ).map(([etykieta, netto, brutto]) => (
              <div key={etykieta} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
                <p className="sm:col-span-2 text-sm font-medium text-slate-800">{etykieta}</p>
                <Pole etykieta="Kwota netto" wymagane={false}>
                  <input inputMode="decimal" value={formularz[netto]} onChange={(event) => zmienPole(netto, event.target.value)} className={klasaPola} placeholder="0,00" />
                </Pole>
                <Pole etykieta="Kwota brutto" wymagane={false}>
                  <input inputMode="decimal" value={formularz[brutto]} onChange={(event) => zmienPole(brutto, event.target.value)} className={klasaPola} placeholder="0,00" />
                </Pole>
              </div>
            ))}
          </div>
        ) : null}

        {zakladka === "zalaczniki" ? (
        <>
        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">5. Załączniki</h3>
        <p className="mt-1 text-xs text-slate-500">
          Do 10 zdjęć z analizatora albo aparatu. W galerii można zaznaczyć kilka naraz. Pliki HEIC z iPhone’a są zapisywane jako JPEG.
        </p>
        <p className="mt-1 text-sm font-medium text-slate-700">
          {zdjecia.length} / {LIMIT_ZDJECIA}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="btn btn-primary cursor-pointer">
            Zrób zdjęcie
            <input type="file" accept="image/*,.heic,.heif" capture="environment" className="hidden" onChange={handleZdjecia} />
          </label>
          <label className="btn btn-outline cursor-pointer">
            Wybierz z galerii
            <input type="file" accept="image/*,.heic,.heif" multiple className="hidden" onChange={handleZdjecia} />
          </label>
        </div>
        {przetwarzamZdjecie ? <p className="mt-3 text-sm text-slate-600">Przetwarzanie zdjęć…</p> : null}
        {zdjecia.length > 0 ? (
          <div className="mt-3 grid gap-3">
            {zdjecia.map((zdjecie, indeks) => (
              <div key={`${indeks}-${zdjecie.src.slice(0, 32)}`} className="rounded-lg border border-slate-200 p-3">
                <div className="flex items-start gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={zdjecie.src} alt={`Zdjęcie nr ${indeks + 1}`} className="h-20 w-20 shrink-0 rounded-lg object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-slate-800">Zdjęcie nr {indeks + 1}</p>
                      <button
                        type="button"
                        onClick={() => setZdjecia((aktualne) => aktualne.filter((_, numer) => numer !== indeks))}
                        className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
                      >
                        ✕
                      </button>
                    </div>
                    <input
                      value={zdjecie.podpis}
                      onChange={(event) =>
                        setZdjecia((aktualne) =>
                          aktualne.map((pozycja, numer) =>
                            numer === indeks ? { ...pozycja, podpis: event.target.value } : pozycja,
                          ),
                        )
                      }
                      className={klasaPola}
                      placeholder="Podpis (opcjonalnie)"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">Załącznik PDF</h3>
        <p className="mt-1 text-xs text-slate-500">
          Opcjonalnie. Strony tego pliku zostaną dodane na końcu gotowego protokołu.
        </p>
        <label className="btn btn-outline mt-3 cursor-pointer">
          Wybierz PDF
          <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={handleZalacznik} />
        </label>
        {nazwaZalacznika ? (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2">
            <p className="min-w-0 truncate text-sm text-slate-800">{nazwaZalacznika}</p>
            <button
              type="button"
              onClick={() => {
                setZalacznikPdf("");
                setNazwaZalacznika("");
              }}
              className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
            >
              ✕
            </button>
          </div>
        ) : null}

        <PodpisNaEkranie
          tytul="Podpis serwisanta"
          opis="Opcjonalnie. Serwisant podpisuje się palcem. Podpis trafi nad kreskę w protokole."
          podpisPoczatkowy={podpisSerwisanta}
          onChange={setPodpisSerwisanta}
        />
        <PodpisNaEkranie podpisPoczatkowy={podpisKlienta} onChange={setPodpisKlienta} />

        <h3 className="mt-6 text-sm font-semibold tracking-wide text-slate-900 uppercase">Zgody</h3>
        <fieldset className="mt-3 space-y-3">
          <legend className="sr-only">Oświadczenie o powierzchni</legend>
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input
              type="radio"
              name="oswiadczenie-powierzchni"
              className="mt-1"
              checked={formularz.wyborOswiadczenia === "300"}
              onChange={() => zmienPole("wyborOswiadczenia", "300")}
            />
            <span>Oświadczam, że powierzchnia użytkowa budynku mieszkalnego jednorodzinnego nie przekracza 300 mkw.</span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input
              type="radio"
              name="oswiadczenie-powierzchni"
              className="mt-1"
              checked={formularz.wyborOswiadczenia === "150"}
              onChange={() => zmienPole("wyborOswiadczenia", "150")}
            />
            <span>Oświadczam, że powierzchnia użytkowa lokalu mieszkalnego nie przekracza 150 mkw.</span>
          </label>
        </fieldset>
        </>
        ) : null}

        {brakSieci || zapisanoWAplikacji ? (
          <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {zapisanoWAplikacji ? (
              <p className="font-semibold">
                Protokół jest zapisany w telefonie. Wyśle się automatycznie po odzyskaniu sieci razem ze zdjęciami.
                Możesz zamknąć to okno.
              </p>
            ) : (
              <p>
                Brak internetu. Protokół zapisze się w telefonie i wyśle sam po odzyskaniu sieci. Możesz też zapisać
                kopię pliku na telefonie.
              </p>
            )}
            {kopiaZapisana ? <p className="mt-1">Kopia została przekazana do zapisania w telefonie.</p> : null}
            <button
              type="button"
              onClick={zapiszKopieNaTelefonie}
              className="btn btn-primary mt-3"
            >
              Zapisz kopię na telefonie
            </button>
          </div>
        ) : null}

        {blad ? (
          <p role="alert" className="mt-4 text-sm font-medium text-red-700">
            {blad}
          </p>
        ) : null}

        <div className="mt-6 flex gap-3">
          <button
            type="submit"
            disabled={zapisuje || przetwarzamZdjecie || zapisanoWAplikacji}
            className="btn btn-primary"
          >
            {zapisuje ? "Zapisywanie…" : edycja ? "Zapisz zmiany" : "Zapisz protokół"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-outline"
          >
            Anuluj
          </button>
        </div>
      </form>
    </div>
  );
}