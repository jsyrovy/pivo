import type { ParsedBeer } from "../schema";
import { beerStreetPricing } from "../pricing";
import { formatStyle } from "../style";
import { isObject, parseNumber, trimString } from "./json-utils";

const EMPTY_TAP = "0";

interface RawBeer {
  nazev?: unknown;
  nazev_pivovaru?: unknown;
  styl?: unknown;
  avb?: unknown;
  epm?: unknown;
  cena04?: unknown;
  cena03?: unknown;
}

interface RawPayload {
  beers?: unknown;
}

export function parseBeerStreetJson(raw: unknown): ParsedBeer[] {
  if (!isObject(raw)) {
    throw new TypeError("Beer Street payload is not an object");
  }
  const payload = raw as RawPayload;
  if (!Array.isArray(payload.beers)) {
    throw new TypeError("Beer Street payload missing `beers` array");
  }

  const items = payload.beers.filter(isObject) as RawBeer[];

  return (
    items
      .map((item, index): ParsedBeer => ({
        name: trimString(item.nazev),
        brewery: trimString(item.nazev_pivovaru),
        style: formatStyle(trimString(item.styl)),
        abv: parseNumber(item.avb),
        degreePlato: parseNumber(item.epm),
        source: "beerstreet",
        order: index + 1,
        pricing: beerStreetPricing(item.cena04, item.cena03),
      }))
      // A free tap comes through as a row with "0" in every field. Filtering after
      // numbering keeps the other beers on their own tap numbers.
      .filter((beer) => !(beer.name === EMPTY_TAP && beer.brewery === EMPTY_TAP))
  );
}
