import type { ParsedBeer } from "../schema";
import { ambasadaPricing, stripAbvPrefix, stripTrailingVolume } from "../pricing";
import { STYLE_KEYWORDS, formatStyle } from "../style";

interface PendingRow {
  name?: string;
  priceRaw?: string;
  description?: string;
}

type CellHandler = {
  element: (el: Element) => void;
  text: (t: Text) => void;
};

function captureCell(
  isSkipped: () => boolean,
  onClose: (text: string) => void,
): CellHandler {
  let buffer = "";
  let active = false;
  return {
    element(el) {
      if (isSkipped()) return;
      buffer = "";
      active = true;
      el.onEndTag(() => {
        onClose(buffer.trim());
        active = false;
      });
    },
    text(t) {
      if (active) buffer += t.text;
    },
  };
}

export async function parseAmbasadaHtml(response: Response): Promise<ParsedBeer[]> {
  const beers: ParsedBeer[] = [];
  let tableEnded = false;
  let pending: PendingRow = {};
  const isSkipped = () => tableEnded;

  const rewriter = new HTMLRewriter()
    .on("table.listek_tab td.listek_tab_nadpis", {
      element() {
        tableEnded = true;
      },
    })
    .on(
      "table.listek_tab td.listek_tab_nazev",
      captureCell(isSkipped, (text) => {
        pending.name = text;
      }),
    )
    .on(
      "table.listek_tab td.listek_tab_cena",
      captureCell(isSkipped, (text) => {
        pending.priceRaw = text;
      }),
    )
    .on(
      "table.listek_tab td.listek_tab_popis",
      captureCell(isSkipped, (text) => {
        if (!pending.name) return;
        pending.description = text;
        const beer = buildBeer(pending, beers.length + 1);
        if (beer) beers.push(beer);
        pending = {};
      }),
    );

  await rewriter.transform(response).text();
  return beers;
}

function buildBeer(row: PendingRow, order: number): ParsedBeer | null {
  const rawName = row.name ?? "";
  if (!rawName) return null;

  // Decimal degrees come with a comma ("13,7° Paulaner"), so the fraction has to be part of the match.
  // The degree sign is sometimes left out ("13,7 Spaten"); a fraction is then what marks the degree,
  // since a bare leading integer may just as well be part of the name ("1516 Lager").
  const degreeMatch = rawName.match(/^(\d+[.,]\d+|\d+(?=\s*°))\s*°?\s*/);
  const degreePlato = degreeMatch ? Number.parseFloat(degreeMatch[1].replace(",", ".")) : null;
  const name = degreeMatch ? rawName.slice(degreeMatch[0].length).trim() : rawName;

  const { abv, brewery, style } = parseDescription(row.description ?? "");
  const pricing = ambasadaPricing(row.priceRaw ?? null, row.description ?? null);

  return {
    name,
    brewery,
    style: formatStyle(style),
    abv,
    degreePlato,
    source: "ambasada",
    order,
    pricing,
  };
}

// The whole part is searched, not just its opening words: a style can carry any number of
// qualifiers before its core noun ("Rustical Wild Sour Ale"), and the length-capped fallback below
// refuses exactly those longer styles, so a narrow window loses them entirely.
function containsStyleKeyword(part: string): boolean {
  const words = part.toLocaleLowerCase("cs-CZ").split(/\s+/);
  return words.some((w) => STYLE_KEYWORDS.has(w));
}

// Fruit and other adjuncts a pub lists ahead of the style ("Black Currant, Raspberry, Blackberry Sour
// Ale"). Only the last item carries the style keyword, so without these the rest of the list would
// land in the brewery.
const FLAVOR_WORDS = new Set([
  "currant", "blackcurrant", "redcurrant", "raspberry", "raspberries", "blackberry", "blackberries",
  "strawberry", "strawberries", "blueberry", "blueberries", "cherry", "cherries", "cranberry",
  "gooseberry", "elderberry", "elderflower", "fruit", "mango", "passionfruit", "peach", "apricot",
  "plum", "pear", "apple", "banana", "pineapple", "coconut", "lime", "lemon", "orange", "grapefruit",
  "yuzu", "guava", "lychee", "rhubarb", "pomegranate", "dates", "vanilla", "cinnamon", "coffee",
  "cocoa", "cacao", "chocolate", "honey", "lactose", "maple", "hazelnut", "tonka",
  "malina", "maliny", "malinami", "ostružiny", "ostružinami", "rybíz", "rybízem", "višně", "višněmi",
  "třešně", "jahody", "jahodami", "borůvky", "borůvkami", "meruňky", "broskve", "švestky", "vanilka",
  "vanilkou", "skořice", "skořicí", "káva", "kávou", "kakao", "med", "medem", "laktóza", "laktózou",
]);

// Words that only make sense next to a flavor ("Black Currant", "Passion Fruit", "mango & lime").
const FLAVOR_FILLERS = new Set(["black", "red", "white", "blood", "passion", "&", "+", "and", "a", "s", "w/", "with"]);

function isFlavorList(part: string): boolean {
  const words = part.toLocaleLowerCase("cs-CZ").split(/\s+/);
  return (
    words.some((w) => FLAVOR_WORDS.has(w)) &&
    words.every((w) => FLAVOR_WORDS.has(w) || FLAVOR_FILLERS.has(w))
  );
}

export function parseDescription(raw: string): {
  abv: number | null;
  brewery: string;
  style: string;
} {
  let desc = raw.trim();
  if (!desc) return { abv: null, brewery: "", style: "" };

  // An unstripped ABV is worse here than a leftover volume: its decimal comma splits off a bare "4"
  // as the first part, which is what the brewery is read from.
  const { abv, rest } = stripAbvPrefix(desc);
  desc = rest;

  if (desc.startsWith("piv. ")) desc = desc.slice(5);

  // Before any comma-splitting: the serving size ends in a decimal comma, so leaving it in splits
  // "0,25l" into "0" and "25l" and pushes the real style into the brewery. The pricing side reads
  // the volume off the untouched description, so cutting it here cannot affect the price.
  desc = stripTrailingVolume(desc);

  const parts = desc.split(",").map((p) => p.trim()).filter((p) => p.length > 0);
  if (parts.length === 0) return { abv, brewery: "", style: "" };

  for (let i = 1; i < parts.length; i++) {
    if (containsStyleKeyword(parts[i])) {
      // The first part always stays: it is the brewery's name, even when that is a fruit.
      let start = i;
      while (start > 1 && isFlavorList(parts[start - 1])) start--;
      return {
        abv,
        brewery: parts.slice(0, start).join(", "),
        style: parts.slice(start).join(", "),
      };
    }
  }

  const totalLen = desc.length;
  const last = parts[parts.length - 1];

  if (parts.length > 1 && last.length <= 40 && totalLen <= 120) {
    return {
      abv,
      brewery: parts.slice(0, -1).join(", "),
      style: last,
    };
  }
  if (totalLen > 120) {
    return {
      abv,
      brewery: parts.slice(0, 2).join(", "),
      style: "",
    };
  }
  return { abv, brewery: desc, style: "" };
}
