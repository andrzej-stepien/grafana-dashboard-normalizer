// Kanonikalizacja dashboardu Grafany: deterministyczna, idempotentna.

export interface NormalizeOptions {
  /** Pola usuwane z poziomu top-level. Domyslnie: ["id", "version", "iteration"]. */
  stripTop?: string[];
  /** Usuwa `current` z elementow templating.list[] (wartosci wybrane runtime). Domyslnie: true. */
  stripVariableCurrent?: boolean;
  /** Przepisuje id paneli sekwencyjnie (1..n, depth-first, z row). Domyslnie: true. */
  renumberPanels?: boolean;
  /** Sortuje top-level `tags`. Domyslnie: true. */
  sortTags?: boolean;
}

export interface NormalizeResult {
  /** Znormalizowany obiekt dashboardu. */
  dashboard: unknown;
  /** Kanoniczna serializacja: 2-space indent, LF, trailing newline. */
  json: string;
  /** Czy json rozni sie od kanonicznej serializacji wejscia. */
  changed: boolean;
}

const DEFAULT_STRIP_TOP: string[] = ["id", "version", "iteration"];

// Sprawdza czy wartosc jest zwyklym obiektem (plain object) - nie tablica, nie null,
// prototyp to Object.prototype lub null.
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Glebokie sortowanie kluczy obiektow (tablice zachowuja kolejnosc).
// Obiekty wynikowe maja null prototype: JSON.parse tworzy "__proto__" jako wlasna
// wlasciwosc, a przypisanie out["__proto__"] na zwyklym obiekcie ustawiloby prototyp
// (utrata klucza + prototype pollution). Null prototype czyni takie przypisanie
// zwykla wlasciwoscia; JSON.stringify dziala bez zmian.
function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const out: Record<string, unknown> = Object.create(null);
    for (const k of keys) {
      out[k] = sortKeysDeep(value[k]);
    }
    return out;
  }
  return value;
}

// Serializacja kanoniczna: 2-space indent, LF, trailing newline.
function serialize(obj: unknown): string {
  return JSON.stringify(obj, null, 2) + "\n";
}

// Przepisuje id paneli sekwencyjnie, depth-first (z zagniezdzonymi panelami w row).
function renumberPanels(panels: unknown[], counter: { n: number }): void {
  for (const p of panels) {
    if (isPlainObject(p)) {
      p["id"] = counter.n++;
      const nested = p["panels"];
      if (Array.isArray(nested)) {
        renumberPanels(nested, counter);
      }
    }
  }
}

export function normalizeDashboard(input: unknown, options?: NormalizeOptions): NormalizeResult {
  // Wejscie musi byc plain objectem.
  if (!isPlainObject(input)) {
    throw new TypeError(
      "normalizeDashboard: input must be a plain object (dashboard JSON), got " +
        (input === null ? "null" : Array.isArray(input) ? "array" : typeof input)
    );
  }

  const opts = {
    stripTop: options?.stripTop ?? DEFAULT_STRIP_TOP,
    stripVariableCurrent: options?.stripVariableCurrent ?? true,
    renumberPanels: options?.renumberPanels ?? true,
    sortTags: options?.sortTags ?? true,
  };

  // Kanoniczna serializacja wejscia (tylko sortowanie kluczy) - do detekcji zmian.
  const inputCanonical = serialize(sortKeysDeep(input));

  // Robocza kopia (sortKeysDeep tworzy nowe obiekty/tablice = deep clone + sort).
  const dash = sortKeysDeep(input) as Record<string, unknown>;

  // Usun top-level pola z stripTop.
  for (const name of opts.stripTop) {
    delete dash[name];
  }

  // Usun `current` z elementow templating.list[].
  if (opts.stripVariableCurrent) {
    const templating = dash["templating"];
    if (isPlainObject(templating)) {
      const list = templating["list"];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (isPlainObject(item)) {
            delete item["current"];
          }
        }
      }
    }
  }

  // Przepisz id paneli sekwencyjnie (depth-first, z zagniezdzonymi).
  if (opts.renumberPanels) {
    const panels = dash["panels"];
    if (Array.isArray(panels)) {
      const counter = { n: 1 };
      renumberPanels(panels, counter);
    }
  }

  // Sortuj top-level tags.
  if (opts.sortTags) {
    const tags = dash["tags"];
    if (Array.isArray(tags)) {
      dash["tags"] = [...tags].sort();
    }
  }

  // Glebokie sortowanie kluczy (ponownie dla bezpieczenstwa po zmianach).
  const normalized = sortKeysDeep(dash);
  const json = serialize(normalized);

  return {
    dashboard: normalized,
    json,
    changed: json !== inputCanonical,
  };
}
