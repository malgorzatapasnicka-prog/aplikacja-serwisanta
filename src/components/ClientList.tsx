"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Calendar,
  ClipboardList,
  Download,
  FileDown,
  Flame,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Trash2,
  User,
  X,
} from "lucide-react";
import { FirebaseError } from "firebase/app";
import {
  arrayRemove,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
} from "firebase/firestore";
import { KOLEKCJE } from "@/lib/collections";
import { formatujDateIso } from "@/lib/daneProtokolu";
import { getDb, getFirebaseApp, gdySesjaAktywna, tokenSesji } from "@/lib/firebase";
import { protokolyZDokumentu, scalProtokoly } from "@/lib/klientDokument";
import { brakSieci, odczytDokumentu, odczytZapytania, zapiszBezCzekania } from "@/lib/zapisOffline";
import { AddProtocolForm } from "@/components/AddProtocolForm";
import { RozliczenieProtokolu } from "@/components/RozliczenieProtokolu";
import type { Protokol } from "@/types/protokol";

type KlientDokument = {
  id: string;
  imie?: string;
  nazwisko?: string;
  imieNazwisko?: string;
  telefon?: string;
  email?: string;
  adres?: string;
  dataOstatniegoPrzegladu?: string;
  smsPrzypomnienieDlaDaty?: string;
  smsPrzypomnienieWyslano?: string;
  numerKotla?: string;
  numeryKotlow?: string[];
  nazwaKotla?: string;
  rodzajKlienta?: "prywatna" | "firma";
  nazwaFirmy?: string;
  nip?: string;
  utworzono?: unknown;
  protokoly?: Protokol[];
};

type SortowanieKlientow = "data-desc" | "data-asc" | "nazwisko-asc" | "nazwisko-desc";

function millisUtworzenia(wartosc: unknown): number {
  if (wartosc == null) return 0;
  if (typeof wartosc === "number" && Number.isFinite(wartosc)) return wartosc;
  if (wartosc instanceof Date) return wartosc.getTime();
  if (typeof wartosc === "string") {
    const czas = Date.parse(wartosc);
    return Number.isNaN(czas) ? 0 : czas;
  }
  if (typeof wartosc === "object") {
    const znacznik = wartosc as { toMillis?: () => number; seconds?: number };
    if (typeof znacznik.toMillis === "function") return znacznik.toMillis();
    if (typeof znacznik.seconds === "number") return znacznik.seconds * 1000;
  }
  return 0;
}

function KomorkaDanych({
  etykieta,
  wartosc,
  ikona,
  dopisek,
}: {
  etykieta: string;
  wartosc?: string;
  ikona?: ReactNode;
  dopisek?: string;
}) {
  if (!wartosc || wartosc.trim() === "") return null;

  return (
    <div className="flex gap-3">
      {ikona ? <span className="mt-0.5 text-slate-400">{ikona}</span> : null}
      <div className="min-w-0">
        <span className="text-xs font-semibold uppercase text-slate-500">{etykieta}</span>
        <span className="mt-1 block break-words text-sm font-medium text-slate-900">{wartosc}</span>
        {dopisek ? <span className="mt-1 block text-xs font-normal text-slate-500">{dopisek}</span> : null}
      </div>
    </div>
  );
}

function dopisekPrzypomnieniaSms(klient: KlientDokument) {
  const data = klient.dataOstatniegoPrzegladu?.trim().slice(0, 10) ?? "";
  if (!data || klient.smsPrzypomnienieDlaDaty?.trim().slice(0, 10) !== data) {
    return undefined;
  }

  const wyslano = klient.smsPrzypomnienieWyslano?.trim().slice(0, 10) ?? "";
  return wyslano
    ? `SMS z przypomnieniem wysłany ${formatujDateIso(wyslano)}.`
    : "SMS z przypomnieniem wysłany.";
}

function numeryKotlowKlienta(klient: { numerKotla?: string; numeryKotlow?: unknown }) {
  const zrodlo = Array.isArray(klient.numeryKotlow)
    ? klient.numeryKotlow.filter((wartosc): wartosc is string => typeof wartosc === "string")
    : [];
  const numery = zrodlo.some((numer) => numer.trim() !== "") ? zrodlo : [(klient.numerKotla || "").trim()];
  const unikalne: string[] = [];
  for (const numer of numery) {
    const czysty = numer.trim();
    if (!czysty || unikalne.includes(czysty)) {
      continue;
    }
    unikalne.push(czysty);
    if (unikalne.length === 5) {
      break;
    }
  }
  return unikalne;
}

function numerZProtokolu(protokol: Protokol) {
  return (protokol.numerKotla || protokol.numerSeryjny || "").trim();
}

export function ClientList({ opisPustej }: { opisPustej?: string }) {
  const [klienci, setKlienci] = useState<KlientDokument[]>([]);
  const [laduje, setLaduje] = useState(true);
  const [szukaj, setSzukaj] = useState("");
  const [sortowanie, setSortowanie] = useState<SortowanieKlientow>("data-desc");
  const [widok, setWidok] = useState<"karty" | "lista">("karty");
  const [podgladId, setPodgladId] = useState<string | null>(null);

  // Stan edycji klienta
  const [edytowanyId, setEdytowanyId] = useState<string | null>(null);
  const [formEdycji, setFormEdycji] = useState<KlientDokument | null>(null);
  const [zapisujeEdycje, setZapisujeEdycje] = useState(false);
  const [blad, setBlad] = useState<string | null>(null);

  // Stan modala protokołu oraz pobierania PDF
  const [protokolKlient, setProtokolKlient] = useState<KlientDokument | null>(null);
  const [protokolDoEdycji, setProtokolDoEdycji] = useState<Protokol | null>(null);
  const [wybranyNumerKotla, setWybranyNumerKotla] = useState("");
  const [protokolyZPodkolekcji, setProtokolyZPodkolekcji] = useState<Record<string, Protokol[]>>({});
  const [pobieramPdfId, setPobieramPdfId] = useState<string | null>(null);
  const [wysylamEmailId, setWysylamEmailId] = useState<string | null>(null);

  useEffect(() => {
    if (!getFirebaseApp()) {
      setLaduje(false);
      return;
    }

    return gdySesjaAktywna((db) => {
      const q = query(
        collection(db, KOLEKCJE.klienci),
        orderBy("utworzono", "desc")
      );

      return onSnapshot(
        q,
        (snapshot) => {
          const lista: KlientDokument[] = snapshot.docs.map((d) => ({
            id: d.id,
            ...d.data(),
          }));
          setKlienci(lista);
          setLaduje(false);
        },
        (err) => {
          console.error("Błąd pobierania klientów:", err);
          setLaduje(false);
        }
      );
    });
  }, []);

  const idsKlientow = [
    ...new Set(
      klienci
        .map((klient) => (typeof klient.id === "string" ? klient.id.trim() : ""))
        .filter((id) => id.length > 0),
    ),
  ].sort();
  const kluczKlientow = idsKlientow.join("\n");

  useEffect(() => {
    const ids = kluczKlientow.split("\n").filter((id) => id.length > 0);
    if (ids.length === 0) {
      return;
    }

    return gdySesjaAktywna((db) => {
    const wypisania = ids.map((klientId) =>
      onSnapshot(
        collection(db, KOLEKCJE.klienci, klientId, "protokoly"),
        (snapshot) => {
          const lista = protokolyZDokumentu(
            snapshot.docs.map((dokument) => ({ ...dokument.data(), id: dokument.id })),
          ) as Protokol[];
          setProtokolyZPodkolekcji((aktualne) => ({ ...aktualne, [klientId]: lista }));
        },
        (err) => {
          console.error("Błąd pobierania protokołów:", err);
        },
      ),
    );

    return () => {
      wypisania.forEach((wypisz) => wypisz());
    };
    });
  }, [kluczKlientow]);

  function protokolyKlienta(klient: KlientDokument) {
    return scalProtokoly(klient.protokoly ?? [], protokolyZPodkolekcji[klient.id] ?? []);
  }

  function otworzProtokol(klient: KlientDokument, numer = "", protokol: Protokol | null = null) {
    setProtokolDoEdycji(protokol);
    setWybranyNumerKotla(numer);
    setProtokolKlient(klient);
  }

  const pobierzImie = (k: KlientDokument) => {
    if (k.imie && k.imie.trim() !== "") return k.imie;
    if (k.imieNazwisko) {
      const czesci = k.imieNazwisko.trim().split(" ");
      return czesci[0] || "";
    }
    return "";
  };

  const pobierzNazwisko = (k: KlientDokument) => {
    if (k.nazwisko && k.nazwisko.trim() !== "") return k.nazwisko;
    if (k.imieNazwisko) {
      const czesci = k.imieNazwisko.trim().split(" ");
      return czesci.slice(1).join(" ") || "";
    }
    return "";
  };

  const kluczAlfabetyczny = (k: KlientDokument) =>
    pobierzNazwisko(k).trim() || (k.nazwaFirmy || "").trim();

  const posortujKlientow = (lista: KlientDokument[]) =>
    [...lista].sort((a, b) => {
      if (sortowanie === "nazwisko-asc" || sortowanie === "nazwisko-desc") {
        const kluczA = kluczAlfabetyczny(a);
        const kluczB = kluczAlfabetyczny(b);
        if (kluczA === "" || kluczB === "") {
          if (kluczA === "" && kluczB === "") return a.id.localeCompare(b.id);
          return kluczA === "" ? 1 : -1;
        }
        const wynik = kluczA.localeCompare(kluczB, "pl", { sensitivity: "base" });
        if (wynik !== 0) return sortowanie === "nazwisko-desc" ? -wynik : wynik;
        const imiona = pobierzImie(a).localeCompare(pobierzImie(b), "pl", { sensitivity: "base" });
        return imiona !== 0 ? imiona : a.id.localeCompare(b.id);
      }

      const roznica = millisUtworzenia(a.utworzono) - millisUtworzenia(b.utworzono);
      if (roznica !== 0) return sortowanie === "data-asc" ? roznica : -roznica;
      return a.id.localeCompare(b.id);
    });

  // Eksport bazy do CSV z UTF-8 BOM
  const handleEksportCSV = () => {
    if (klienci.length === 0) {
      alert("Baza klientów jest pusta.");
      return;
    }

    const naglowki = [
      "ID",
      "Rodzaj",
      "Nazwa firmy",
      "NIP",
      "Imię",
      "Nazwisko",
      "Telefon",
      "E-mail",
      "Adres",
      "Numer kotła",
      "Data ostatniego przeglądu",
    ];

    const wiersze = posortujKlientow(klienci).map((k) => [
      `"${(k.id || "").replace(/"/g, '""')}"`,
      `"${(k.rodzajKlienta === "firma" ? "Firma" : "Osoba prywatna").replace(/"/g, '""')}"`,
      `"${(k.nazwaFirmy || "").replace(/"/g, '""')}"`,
      `"${(k.nip || "").replace(/"/g, '""')}"`,
      `"${pobierzImie(k).replace(/"/g, '""')}"`,
      `"${pobierzNazwisko(k).replace(/"/g, '""')}"`,
      `"${(k.telefon || "").replace(/"/g, '""')}"`,
      `"${(k.email || "").replace(/"/g, '""')}"`,
      `"${(k.adres || "").replace(/"/g, '""')}"`,
      `"${(k.numerKotla || "").replace(/"/g, '""')}"`,
      `"${(k.dataOstatniegoPrzegladu || "").replace(/"/g, '""')}"`,
    ]);

    const zawartoscCSV =
      "\uFEFF" +
      [naglowki.join(";"), ...wiersze.map((w) => w.join(";"))].join("\r\n");

    const blob = new Blob([zawartoscCSV], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const dzisiejszaData = new Date().toISOString().split("T")[0];

    link.setAttribute("href", url);
    link.setAttribute("download", `baza_klientow_${dzisiejszaData}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Pobieranie PDF metodą POST do /api/protokol/pdf
  const handlePobierzPdf = async (
    klientId: string,
    protokolId: string,
    nazwaRaportu: string
  ) => {
    if (brakSieci()) {
      alert("Brak internetu. PDF z serwera pobierzesz po odzyskaniu sieci. Do tego czasu protokół jest bezpieczny w telefonie.");
      return;
    }
    try {
      setPobieramPdfId(protokolId);

      const token = await tokenSesji();
      const res = await fetch("/api/protokol/pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ klientId, protokolId }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.blad || `Błąd pobierania (${res.status})`);
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${nazwaRaportu || "protokol"}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Nie udało się pobrać PDF.";
      alert(msg);
    } finally {
      setPobieramPdfId(null);
    }
  };

  const handleWyslijEmail = async (klient: KlientDokument, protokolId: string) => {
    if (brakSieci()) {
      alert("Brak internetu. Raport wyślesz e-mailem po odzyskaniu sieci. Do tego czasu protokół jest bezpieczny w telefonie.");
      return;
    }
    const db = getDb();
    if (!db) {
      return;
    }

    let adres = klient.email?.trim() || "";
    if (!adres) {
      const podany = window.prompt("Podaj adres e-mail klienta, na który wysłać raport:");
      if (podany === null) {
        return;
      }
      adres = podany.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adres)) {
        alert("Podaj prawidłowy adres e-mail.");
        return;
      }
      try {
        await zapiszBezCzekania(updateDoc(doc(db, KOLEKCJE.klienci, klient.id), { email: adres }));
      } catch (err) {
        console.error("Błąd zapisu adresu e-mail:", err);
        alert("Nie udało się zapisać adresu e-mail klienta.");
        return;
      }
    }

    try {
      setWysylamEmailId(protokolId);

      const token = await tokenSesji();
      const wysylka = await fetch("/api/send-report", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          email: adres,
          klientId: klient.id,
          protokolId,
        }),
      });

      if (!wysylka.ok) {
        const errData = await wysylka.json().catch(() => ({}));
        throw new Error(errData.blad || `Błąd wysyłki (${wysylka.status})`);
      }

      alert(`Raport został wysłany na adres ${adres}.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Nie udało się wysłać raportu.";
      alert(msg);
    } finally {
      setWysylamEmailId(null);
    }
  };

  // Usuwanie całego klienta
  const handleUsun = async (id: string, nazwa?: string) => {
    const potwierdzenie = window.confirm(
      `Czy na pewno chcesz bezpowrotnie usunąć klienta: ${nazwa || "bez nazwy"}?`
    );
    if (!potwierdzenie) return;

    const db = getDb();
    if (!db) return;

    try {
      const klient = klienci.find((pozycja) => pozycja.id === id);
      const protokoly = klient ? protokolyKlienta(klient) : [];
      const podkolekcja = await odczytZapytania(collection(db, KOLEKCJE.klienci, id, "protokoly"));
      await zapiszBezCzekania(Promise.all([
        ...podkolekcja.docs.map((dokument) => deleteDoc(dokument.ref).catch(() => undefined)),
        ...protokoly.map((protokol) =>
          deleteDoc(doc(db, KOLEKCJE.zalacznikiProtokolu, protokol.id)).catch(() => undefined),
        ),
      ]));
      await zapiszBezCzekania(deleteDoc(doc(db, KOLEKCJE.klienci, id)));
    } catch (err) {
      console.error("Błąd podczas usuwania klienta:", err);
      alert("Nie udało się usunąć klienta. Sprawdź uprawnienia w Firestore.");
    }
  };

  // Usuwanie konkretnego raportu/protokołu
  const handleUsunProtokol = async (
    klientId: string,
    protokolId: string,
    nazwaRaportu: string
  ) => {
    const potwierdzenie = window.confirm(
      `Czy na pewno chcesz usunąć raport "${nazwaRaportu}"?`
    );
    if (!potwierdzenie) return;

    const db = getDb();
    if (!db) {
      alert("Brak sesji serwisanta. Zaloguj się ponownie.");
      return;
    }

    try {
      const refPodkolekcji = doc(db, KOLEKCJE.klienci, klientId, "protokoly", protokolId);
      let usunietoZPodkolekcji = false;
      let bylWPodkolekcji = false;
      let bladPodkolekcji: unknown = null;
      try {
        const odczytPodkolekcji = await odczytDokumentu(refPodkolekcji);
        if (odczytPodkolekcji.exists()) {
          bylWPodkolekcji = true;
          await zapiszBezCzekania(deleteDoc(refPodkolekcji));
          usunietoZPodkolekcji = true;
        }
      } catch (error) {
        bladPodkolekcji = error;
      }

      const refKlienta = doc(db, KOLEKCJE.klienci, klientId);
      const odczytKlienta = await odczytDokumentu(refKlienta);
      const tablica = odczytKlienta.data()?.protokoly;
      const znaleziony = Array.isArray(tablica)
        ? tablica.find(
            (pozycja) =>
              !!pozycja && typeof pozycja === "object" && (pozycja as { id?: unknown }).id === protokolId,
          )
        : undefined;
      if (znaleziony) {
        await zapiszBezCzekania(updateDoc(refKlienta, { protokoly: arrayRemove(znaleziony) }));
      }

      if (bladPodkolekcji && (bylWPodkolekcji || !znaleziony)) {
        throw bladPodkolekcji;
      }

      if (!usunietoZPodkolekcji && !znaleziony && !bladPodkolekcji) {
        alert("Nie znaleziono tego raportu w bazie.");
        return;
      }

      setProtokolyZPodkolekcji((aktualne) => ({
        ...aktualne,
        [klientId]: (aktualne[klientId] ?? []).filter((protokol) => protokol.id !== protokolId),
      }));
      await zapiszBezCzekania(deleteDoc(doc(db, KOLEKCJE.zalacznikiProtokolu, protokolId))).catch(() => undefined);
    } catch (err) {
      console.error("Błąd usuwania protokołu:", err);
      const kod = err instanceof FirebaseError ? err.code : "";
      if (kod === "permission-denied") {
        alert(
          "Firestore odrzuciło usunięcie raportu. Reguła musi pozwalać na delete zalogowanemu serwisantowi, także w podkolekcji protokoły.",
        );
        return;
      }
      const msg = err instanceof Error ? err.message : "";
      alert(msg ? `Nie udało się usunąć protokołu. ${msg}` : "Nie udało się usunąć protokołu.");
    }
  };

  const handleStartEdycja = (klient: KlientDokument) => {
    setEdytowanyId(klient.id);
    setFormEdycji({
      ...klient,
      imie: pobierzImie(klient),
      nazwisko: pobierzNazwisko(klient),
      numeryKotlow: numeryKotlowKlienta(klient).length > 0 ? numeryKotlowKlienta(klient) : [""],
    });
    setBlad(null);
  };

  const handleAnulujEdycje = () => {
    setEdytowanyId(null);
    setFormEdycji(null);
    setBlad(null);
  };

  const handleZapiszEdycje = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edytowanyId || !formEdycji) return;

    const db = getDb();
    if (!db) return;

    setZapisujeEdycje(true);
    setBlad(null);

    try {
      const docRef = doc(db, KOLEKCJE.klienci, edytowanyId);
      const imieTrim = formEdycji.imie?.trim() || "";
      const nazwiskoTrim = formEdycji.nazwisko?.trim() || "";

      const numeryKotlow = (formEdycji.numeryKotlow || [formEdycji.numerKotla || ""])
        .map((numer) => numer.trim())
        .slice(0, 5);
      while (numeryKotlow.length > 0 && numeryKotlow[numeryKotlow.length - 1] === "") {
        numeryKotlow.pop();
      }

      await zapiszBezCzekania(
        updateDoc(docRef, {
        rodzajKlienta: formEdycji.rodzajKlienta === "firma" ? "firma" : "prywatna",
        nazwaFirmy: formEdycji.rodzajKlienta === "firma" ? formEdycji.nazwaFirmy?.trim() || "" : "",
        nip: formEdycji.rodzajKlienta === "firma" ? (formEdycji.nip || "").replace(/\s/g, "") : "",
        imie: imieTrim,
        nazwisko: nazwiskoTrim,
        imieNazwisko: `${imieTrim} ${nazwiskoTrim}`.trim(),
        telefon: formEdycji.telefon?.trim() || "",
        email: formEdycji.email?.trim() || "",
        adres: formEdycji.adres?.trim() || "",
        dataOstatniegoPrzegladu: formEdycji.dataOstatniegoPrzegladu || "",
        numeryKotlow,
        numerKotla: numeryKotlow.find((numer) => numer !== "") || "",
        }),
      );
      setEdytowanyId(null);
      setFormEdycji(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Błąd zapisu edycji.";
      setBlad(msg);
    } finally {
      setZapisujeEdycje(false);
    }
  };

  if (laduje) {
    return (
      <div className="card text-center text-sm text-slate-500">
        Ładowanie listy klientów...
      </div>
    );
  }

  if (klienci.length === 0) {
    return (
      <div className="card border-dashed text-center text-sm text-slate-500 shadow-none">
        {opisPustej || "Brak zapisanych klientów w bazie."}
      </div>
    );
  }

  const przefiltrowani = posortujKlientow(klienci).filter((k) => {
    const q = szukaj.toLowerCase();
    const imie = pobierzImie(k).toLowerCase();
    const nazwisko = pobierzNazwisko(k).toLowerCase();
    const calosc = `${imie} ${nazwisko}`;

    return (
      calosc.includes(q) ||
      (k.telefon || "").toLowerCase().includes(q) ||
      (k.adres || "").toLowerCase().includes(q) ||
      (k.nazwaFirmy || "").toLowerCase().includes(q) ||
      (k.nip || "").toLowerCase().includes(q) ||
      numeryKotlowKlienta(k).some((numer) => numer.toLowerCase().includes(q))
    );
  });
  const klienciDoKart =
    widok === "lista" ? przefiltrowani.filter((klient) => klient.id === podgladId) : przefiltrowani;

  return (
    <div className="space-y-6">
      {/* Pasek narzędzi: Wyszukiwarka + CSV */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <input
          type="text"
          value={szukaj}
          onChange={(e) => setSzukaj(e.target.value)}
          placeholder="Szukaj klienta (imię, nazwisko, telefon, adres, numer kotła)..."
          className="field flex-1"
        />
        <select
          value={sortowanie}
          onChange={(e) => setSortowanie(e.target.value as SortowanieKlientow)}
          aria-label="Sortowanie klientów"
          className="field w-auto font-medium"
        >
          <option value="data-desc">Data dodania: najnowsi</option>
          <option value="data-asc">Data dodania: najstarsi</option>
          <option value="nazwisko-asc">Nazwisko: A–Z</option>
          <option value="nazwisko-desc">Nazwisko: Z–A</option>
        </select>
        <button
          type="button"
          onClick={handleEksportCSV}
          className="btn btn-outline"
          title="Pobierz bazę do arkusza kalkulacyjnego"
        >
          <Download className="h-4 w-4 text-slate-400" aria-hidden />
          Pobierz CSV
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium text-slate-700">
          {szukaj.trim()
            ? `${przefiltrowani.length} z ${klienci.length} klientów`
            : `${klienci.length} ${klienci.length === 1 ? "klient" : "klientów"}`}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={widok === "karty"}
            onClick={() => setWidok("karty")}
            className={widok === "karty" ? "btn btn-primary" : "btn btn-outline"}
          >
            Karty
          </button>
          <button
            type="button"
            aria-pressed={widok === "lista"}
            onClick={() => setWidok("lista")}
            className={widok === "lista" ? "btn btn-primary" : "btn btn-outline"}
          >
            Lista
          </button>
        </div>
      </div>

      {widok === "lista" ? (
        <div className="max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2">Lp.</th>
                <th className="border-b border-slate-200 px-3 py-2">Klient</th>
                <th className="border-b border-slate-200 px-3 py-2">Telefon</th>
                <th className="border-b border-slate-200 px-3 py-2">Adres</th>
                <th className="border-b border-slate-200 px-3 py-2">Kotły</th>
                <th className="border-b border-slate-200 px-3 py-2">Ostatni przegląd</th>
              </tr>
            </thead>
            <tbody>
              {przefiltrowani.map((klient, indeks) => {
                const nazwa =
                  `${pobierzImie(klient)} ${pobierzNazwisko(klient)}`.trim() ||
                  klient.nazwaFirmy ||
                  "Klient bez nazwy";
                const otwarty = podgladId === klient.id;
                return (
                  <tr
                    key={klient.id}
                    onClick={() => setPodgladId(otwarty ? null : klient.id)}
                    className={`cursor-pointer ${otwarty ? "bg-slate-100" : "hover:bg-slate-50"}`}
                  >
                    <td className="border-b border-slate-100 px-3 py-2 tabular-nums text-slate-500">{indeks + 1}</td>
                    <td className="border-b border-slate-100 px-3 py-2 font-medium text-slate-900">{nazwa}</td>
                    <td className="border-b border-slate-100 px-3 py-2">{klient.telefon || "—"}</td>
                    <td className="border-b border-slate-100 px-3 py-2">{klient.adres || "—"}</td>
                    <td className="border-b border-slate-100 px-3 py-2">
                      {numeryKotlowKlienta(klient).join(", ") || "—"}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2">{klient.dataOstatniegoPrzegladu || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {widok === "lista" && klienciDoKart.length > 0 ? (
        <p className="text-sm text-slate-500">Poniżej jest karta wybranego klienta. Kolejne kliknięcie wiersza ją zamyka.</p>
      ) : null}

      {/* Lista kafelków */}
      <div className="space-y-6">
        {klienciDoKart.map((klient) => {
          const imie = pobierzImie(klient);
          const nazwisko = pobierzNazwisko(klient);
          const protokoly = protokolyKlienta(klient);
          const kotly = numeryKotlowKlienta(klient);
          const pelnaNazwa = `${imie} ${nazwisko}`.trim() || "Klient bez nazwy";
          const czyEdytowany = edytowanyId === klient.id;

          if (czyEdytowany && formEdycji) {
            return (
              <form
                key={klient.id}
                onSubmit={handleZapiszEdycje}
                className="card space-y-6"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">
                    Edycja danych klienta
                  </span>
                  {blad && <span className="text-xs text-red-600">{blad}</span>}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
                  <div className="sm:col-span-2">
                    <span className="text-xs font-semibold uppercase text-slate-500">Rodzaj klienta</span>
                    <div className="mt-1 flex flex-wrap gap-3">
                      <label className="flex min-h-11 items-center gap-2 text-sm text-slate-900">
                        <input
                          type="radio"
                          name="rodzajEdycji"
                          checked={formEdycji.rodzajKlienta !== "firma"}
                          onChange={() =>
                            setFormEdycji({ ...formEdycji, rodzajKlienta: "prywatna", nazwaFirmy: "", nip: "" })
                          }
                        />
                        Osoba prywatna
                      </label>
                      <label className="flex min-h-11 items-center gap-2 text-sm text-slate-900">
                        <input
                          type="radio"
                          name="rodzajEdycji"
                          checked={formEdycji.rodzajKlienta === "firma"}
                          onChange={() => setFormEdycji({ ...formEdycji, rodzajKlienta: "firma" })}
                        />
                        Firma
                      </label>
                    </div>
                  </div>
                  {formEdycji.rodzajKlienta === "firma" ? (
                    <>
                      <div>
                        <label className="text-xs font-semibold uppercase text-slate-500">Nazwa firmy</label>
                        <input
                          type="text"
                          value={formEdycji.nazwaFirmy || ""}
                          onChange={(e) => setFormEdycji({ ...formEdycji, nazwaFirmy: e.target.value })}
                          className="field mt-1"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold uppercase text-slate-500">NIP</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={formEdycji.nip || ""}
                          onChange={(e) => setFormEdycji({ ...formEdycji, nip: e.target.value })}
                          placeholder="10 cyfr"
                          className="field mt-1"
                        />
                      </div>
                    </>
                  ) : null}
                  <div>
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Imię
                    </label>
                    <input
                      type="text"
                      value={formEdycji.imie || ""}
                      onChange={(e) =>
                        setFormEdycji({ ...formEdycji, imie: e.target.value })
                      }
                      className="field mt-1"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Nazwisko
                    </label>
                    <input
                      type="text"
                      value={formEdycji.nazwisko || ""}
                      onChange={(e) =>
                        setFormEdycji({ ...formEdycji, nazwisko: e.target.value })
                      }
                      className="field mt-1"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Telefon
                    </label>
                    <input
                      type="tel"
                      value={formEdycji.telefon || ""}
                      onChange={(e) =>
                        setFormEdycji({ ...formEdycji, telefon: e.target.value })
                      }
                      className="field mt-1"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      E-mail
                    </label>
                    <input
                      type="email"
                      value={formEdycji.email || ""}
                      onChange={(e) =>
                        setFormEdycji({ ...formEdycji, email: e.target.value })
                      }
                      className="field mt-1"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Adres
                    </label>
                    <input
                      type="text"
                      value={formEdycji.adres || ""}
                      onChange={(e) =>
                        setFormEdycji({ ...formEdycji, adres: e.target.value })
                      }
                      className="field mt-1"
                    />
                  </div>

                  {(formEdycji.numeryKotlow || [formEdycji.numerKotla || ""]).map((numer, indeks) => (
                    <div key={indeks}>
                      <label className="text-xs font-semibold uppercase text-slate-500">
                        Numer kotła {indeks + 1}
                      </label>
                      <input
                        type="text"
                        value={numer}
                        onChange={(e) => {
                          const numeryKotlow = [...(formEdycji.numeryKotlow || [formEdycji.numerKotla || ""])];
                          numeryKotlow[indeks] = e.target.value;
                          setFormEdycji({ ...formEdycji, numeryKotlow });
                        }}
                        className="field mt-1"
                      />
                    </div>
                  ))}

                  {(formEdycji.numeryKotlow || [formEdycji.numerKotla || ""]).length < 5 ? (
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() =>
                          setFormEdycji({
                            ...formEdycji,
                            numeryKotlow: [...(formEdycji.numeryKotlow || [formEdycji.numerKotla || ""]), ""],
                          })
                        }
                        className="btn btn-outline"
                      >
                        Dodaj kolejny kocioł
                      </button>
                    </div>
                  ) : null}

                  <div>
                    <label className="text-xs font-semibold uppercase text-slate-500">
                      Data ostatniego przeglądu
                    </label>
                    <input
                      type="date"
                      value={formEdycji.dataOstatniegoPrzegladu || ""}
                      onChange={(e) =>
                        setFormEdycji({
                          ...formEdycji,
                          dataOstatniegoPrzegladu: e.target.value,
                        })
                      }
                      className="field mt-1"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleAnulujEdycje}
                    className="btn btn-outline"
                  >
                    Anuluj
                  </button>
                  <button
                    type="submit"
                    disabled={zapisujeEdycje}
                    className="btn btn-primary"
                  >
                    {zapisujeEdycje ? "Zapisywanie..." : "Zapisz zmiany"}
                  </button>
                </div>
              </form>
            );
          }

          function wierszProtokolu(protokol: Protokol, pokazKociol = false) {
            const numer = numerZProtokolu(protokol);
            return (
              <div key={protokol.id}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div>
                    <strong className="font-medium text-slate-900">{protokol.nazwaRaportu}</strong>
                    <span className="ml-2 text-slate-500">({protokol.dataWypelnienia})</span>
                    {pokazKociol && numer ? <span className="ml-2 text-slate-500">Kocioł {numer}</span> : null}
                    <span className="ml-2 text-sm font-medium text-slate-900">{protokol.czynnosci}</span>
                  </div>
                  <div className="ml-auto flex items-center gap-3">
                    <button
                      type="button"
                      disabled={pobieramPdfId === protokol.id}
                      onClick={() => handlePobierzPdf(klient.id, protokol.id, protokol.nazwaRaportu)}
                      className="btn btn-outline btn-sm"
                    >
                      <FileDown className="h-4 w-4 text-slate-400" aria-hidden />
                      {pobieramPdfId === protokol.id ? "Generowanie..." : "Pobierz PDF"}
                    </button>
                    <button
                      type="button"
                      onClick={() => otworzProtokol(klient, numer, protokol)}
                      className="btn btn-outline btn-sm"
                    >
                      <Pencil className="h-4 w-4 text-slate-400" aria-hidden />
                      Edytuj
                    </button>
                    <button
                      type="button"
                      disabled={wysylamEmailId === protokol.id}
                      onClick={() => handleWyslijEmail(klient, protokol.id)}
                      className="btn btn-outline btn-sm"
                    >
                      <Mail className="h-4 w-4 text-slate-400" aria-hidden />
                      {wysylamEmailId === protokol.id ? "Wysyłanie..." : "Wyślij na e-mail"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUsunProtokol(klient.id, protokol.id, protokol.nazwaRaportu)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-50 hover:text-slate-600"
                      title="Usuń ten raport"
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>
                <RozliczenieProtokolu protokol={protokol} />
              </div>
            );
          }

          const protokolyInnychKotlow =
            kotly.length > 1
              ? protokoly.filter((protokol) => !kotly.includes(numerZProtokolu(protokol)))
              : [];

          return (
            <div
              key={klient.id}
              className="card"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-slate-900">
                  {pelnaNazwa}
                </h3>

                <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => otworzProtokol(klient, kotly.length === 1 ? kotly[0] : "")}
                    className="btn btn-primary"
                  >
                    <ClipboardList className="h-4 w-4" aria-hidden />
                    Raport z wizyty
                  </button>
                  <button
                    type="button"
                    disabled={wysylamEmailId !== null && wysylamEmailId === protokoly[0]?.id}
                    onClick={() => {
                      const ostatni = protokoly[0];
                      if (!ostatni) {
                        alert("Najpierw zapisz raport z wizyty. Potem można wysłać go na e-mail.");
                        return;
                      }
                      handleWyslijEmail(klient, ostatni.id);
                    }}
                    className="btn btn-outline"
                  >
                    <Mail className="h-4 w-4 text-slate-400" aria-hidden />
                    Wyślij na e-mail
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartEdycja(klient)}
                    className="btn btn-outline"
                  >
                    <Pencil className="h-4 w-4 text-slate-400" aria-hidden />
                    Edytuj
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUsun(klient.id, pelnaNazwa)}
                    className="btn btn-outline"
                  >
                    <Trash2 className="h-4 w-4 text-slate-400" aria-hidden />
                    Usuń
                  </button>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
                <KomorkaDanych etykieta="Imię" wartosc={imie} ikona={<User className="h-4 w-4" aria-hidden />} />
                <KomorkaDanych etykieta="Nazwisko" wartosc={nazwisko} ikona={<User className="h-4 w-4" aria-hidden />} />
                <KomorkaDanych etykieta="Telefon" wartosc={klient.telefon} ikona={<Phone className="h-4 w-4" aria-hidden />} />
                <KomorkaDanych etykieta="E-mail" wartosc={klient.email} ikona={<Mail className="h-4 w-4" aria-hidden />} />
                <KomorkaDanych etykieta="Adres" wartosc={klient.adres} ikona={<MapPin className="h-4 w-4" aria-hidden />} />
                <KomorkaDanych etykieta="Nazwa firmy" wartosc={klient.nazwaFirmy} />
                <KomorkaDanych etykieta="NIP" wartosc={klient.nip} />
                {numeryKotlowKlienta(klient).map((numer, indeks) =>
                  numer ? (
                    <KomorkaDanych
                      key={`${klient.id}-kociol-${indeks}`}
                      etykieta={`Numer kotła ${indeks + 1}`}
                      wartosc={numer}
                      ikona={<Flame className="h-4 w-4" aria-hidden />}
                    />
                  ) : null,
                )}
                <KomorkaDanych
                  etykieta="Data ostatniego przeglądu"
                  wartosc={klient.dataOstatniegoPrzegladu}
                  ikona={<Calendar className="h-4 w-4" aria-hidden />}
                  dopisek={dopisekPrzypomnieniaSms(klient)}
                />
              </div>

              {kotly.length > 1 ? (
                <div className="mt-6 space-y-3">
                  <span className="text-xs font-semibold uppercase text-slate-500">
                    Protokoły według kotłów ({kotly.length})
                  </span>
                  {kotly.map((numer) => {
                    const dlaKotla = protokoly.filter((protokol) => numerZProtokolu(protokol) === numer);
                    return (
                      <div key={`${klient.id}-protokoly-${numer}`} className="rounded-lg border border-slate-200 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">Kocioł {numer}</span>
                          <button
                            type="button"
                            onClick={() => otworzProtokol(klient, numer)}
                            className="btn btn-primary btn-sm"
                          >
                            <ClipboardList className="h-4 w-4" aria-hidden />
                            Nowy protokół
                          </button>
                        </div>
                        {dlaKotla.length === 0 ? (
                          <p className="mt-2 text-sm text-slate-500">Brak protokołu dla tego kotła.</p>
                        ) : (
                          <div className="mt-3 space-y-4">{dlaKotla.map((protokol) => wierszProtokolu(protokol))}</div>
                        )}
                      </div>
                    );
                  })}
                  {protokolyInnychKotlow.length > 0 ? (
                    <div className="space-y-4">
                      <span className="text-xs font-semibold uppercase text-slate-500">
                        Pozostałe protokoły ({protokolyInnychKotlow.length})
                      </span>
                      {protokolyInnychKotlow.map((protokol) => wierszProtokolu(protokol, true))}
                    </div>
                  ) : null}
                </div>
              ) : protokoly.length > 0 ? (
                <div className="mt-6">
                  <span className="text-xs font-semibold uppercase text-slate-500">
                    Wystawione protokoły ({protokoly.length}):
                  </span>
                  <div className="mt-4 space-y-4">{protokoly.map((protokol) => wierszProtokolu(protokol))}</div>
                </div>
              ) : null}
            </div>
          );
        })}

        {przefiltrowani.length === 0 && (
          <div className="card border-dashed text-center text-sm text-slate-500 shadow-none">
            Brak klientów pasujących do frazy &quot;{szukaj}&quot;.
          </div>
        )}
      </div>

      {/* Modal dodawania nowego protokołu z wizyty */}
      {protokolKlient && (
        <AddProtocolForm
          klientId={protokolKlient.id}
          imieNazwisko={`${pobierzImie(protokolKlient)} ${pobierzNazwisko(
            protokolKlient
          )}`.trim()}
          numerKotla={protokolDoEdycji ? numerZProtokolu(protokolDoEdycji) : wybranyNumerKotla}
          numeryKotlow={numeryKotlowKlienta(protokolKlient)}
          nazwaKotla={protokolKlient.nazwaKotla}
          numeryProtokolow={klienci.flatMap((klient) =>
            protokolyKlienta(klient).map((protokol) => protokol.numerProtokolu ?? ""),
          )}
          protokol={protokolDoEdycji ?? undefined}
          onClose={() => {
            setProtokolKlient(null);
            setProtokolDoEdycji(null);
            setWybranyNumerKotla("");
          }}
        />
      )}
    </div>
  );
}