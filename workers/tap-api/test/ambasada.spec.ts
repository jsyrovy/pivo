import { describe, it, expect } from "vitest";
import { parseAmbasadaHtml, parseDescription } from "../src/parsers/ambasada";
import {
  AMBASADA_EMPTY_FIXTURE,
  AMBASADA_FIXTURE,
  AMBASADA_LONG_DESC_FIXTURE,
} from "./fixtures";

function htmlResponse(body: string): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

describe("parseAmbasadaHtml", () => {
  it("returns beers in appearance order with 1-indexed order", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers.map((b) => b.name)).toEqual(["IPA", "Stout", "Mystery Ale"]);
    expect(beers.map((b) => b.order)).toEqual([1, 2, 3]);
  });

  it("extracts degreePlato from name and strips it", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers[0]).toMatchObject({ name: "IPA", degreePlato: 12 });
    expect(beers[1]).toMatchObject({ name: "Stout", degreePlato: null });
  });

  it("extracts a decimal degree written with a comma", async () => {
    const html = `<table class="listek_tab">
      <tr><td class="listek_tab_nazev">13,7° Paulaner</td><td class="listek_tab_cena">95</td></tr>
      <tr><td class="listek_tab_popis">5,8% alc. piv. Paulaner, Oktoberfest Bier 0,5 l</td></tr>
      <tr><td class="listek_tab_nazev">13.7 ° Hofbrau</td><td class="listek_tab_cena">95</td></tr>
      <tr><td class="listek_tab_popis">6,3% alc. piv. Hofbräu München, Oktoberfestbier 0,5 l</td></tr>
    </table>`;
    const beers = await parseAmbasadaHtml(htmlResponse(html));
    expect(beers[0]).toMatchObject({ name: "Paulaner", degreePlato: 13.7 });
    expect(beers[1]).toMatchObject({ name: "Hofbrau", degreePlato: 13.7 });
  });

  it("extracts a decimal degree without the degree sign but keeps a bare leading integer", async () => {
    const html = `<table class="listek_tab">
      <tr><td class="listek_tab_nazev">13,7 Spaten</td><td class="listek_tab_cena">95</td></tr>
      <tr><td class="listek_tab_popis">5,9% alc. piv. Spaten, Oktoberfestbier 0,5 l</td></tr>
      <tr><td class="listek_tab_nazev">1516 Lager</td><td class="listek_tab_cena">95</td></tr>
      <tr><td class="listek_tab_popis">5,0% alc. piv. Chmelař, Ležák 0,5 l</td></tr>
    </table>`;
    const beers = await parseAmbasadaHtml(htmlResponse(html));
    expect(beers[0]).toMatchObject({ name: "Spaten", degreePlato: 13.7 });
    expect(beers[1]).toMatchObject({ name: "1516 Lager", degreePlato: null });
  });

  it("parses pipe-separated prices with secondary for 0,3 l", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers[0].pricing).toEqual({
      halfLiterCzk: 120,
      reference: null,
      secondary: { priceCzk: 80, volumeLiters: 0.3 },
    });
  });

  it("converts single price using trailing volume in description", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers[1].pricing).toEqual({
      halfLiterCzk: 100,
      reference: { priceCzk: 60, volumeLiters: 0.3 },
      secondary: null,
    });
  });

  it("keeps single price as-is when description has no volume", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers[2].pricing).toEqual({
      halfLiterCzk: 90,
      reference: null,
      secondary: null,
    });
  });

  it("stops collecting after td.listek_tab_nadpis", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers).toHaveLength(3);
    expect(beers.map((b) => b.name)).not.toContain("Should not appear");
  });

  it("returns empty array when table only has nadpis", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_EMPTY_FIXTURE));
    expect(beers).toEqual([]);
  });

  it("uses style keyword to split brewery and style in long descriptions", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_LONG_DESC_FIXTURE));
    expect(beers).toHaveLength(1);
    expect(beers[0].brewery).toBe(
      "Pivovar s Velmi Dlouhym Nazvem a Popisem, Okres Hodne Velmi Daleko od Centra, Nadmorska Vyska 800 m",
    );
    expect(beers[0].style).toBe("Pale ale with various adjuncts");
  });

  it("keeps the serving size out of the style", async () => {
    // Same fixture as the pricing tests above, which still read 0,5 l / 0,3 l off the untouched
    // description -- the two readings of the volume are independent.
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers.map((b) => b.style)).toEqual(["India pale ale", "Dry stout", ""]);
  });

  it("tags source as ambasada", async () => {
    const beers = await parseAmbasadaHtml(htmlResponse(AMBASADA_FIXTURE));
    expect(beers.every((b) => b.source === "ambasada")).toBe(true);
  });
});

describe("parseDescription", () => {
  it("extracts abv with comma decimal", () => {
    expect(parseDescription("4,8% alc. piv. X, IPA")).toEqual({
      abv: 4.8,
      brewery: "X",
      style: "IPA",
    });
  });

  it("extracts abv when the abbreviation dot is missing (Jackpot case)", () => {
    // Without the ABV stripped, its decimal comma splits off a bare "4" as the first part -- and
    // the brewery is read from the front, so the whole pairing loses its strongest disambiguator.
    expect(
      parseDescription("4,2% alc piv. Clock, Potštejn, Tangerine Infused Pale Ale, 0,5l"),
    ).toEqual({
      abv: 4.2,
      brewery: "Clock, Potštejn",
      style: "Tangerine Infused Pale Ale",
    });
  });

  it("reads an ABV mistyped with a degree sign (Toasted Marshmallow Cloud case)", () => {
    expect(parseDescription("10° alc. piv. Agent, Olešnice, Imperial Pastry Stout, 0,25l")).toEqual({
      abv: 10,
      brewery: "Agent, Olešnice",
      style: "Imperial Pastry Stout",
    });
  });

  it("does not read a degree without 'alc' as an ABV", () => {
    expect(parseDescription("7° Stupňů, IPA")).toEqual({ abv: null, brewery: "7° Stupňů", style: "IPA" });
    expect(parseDescription("0° alcohol free, Pivovar ABC")).toMatchObject({
      abv: null,
      brewery: "0° alcohol free",
    });
  });

  it("does not bite 'alc' out of a longer word", () => {
    expect(parseDescription("5% alcohol free, Pivovar ABC")).toMatchObject({
      abv: null,
      brewery: "5% alcohol free",
    });
  });

  it("handles description without style heuristic", () => {
    expect(parseDescription("piv. Just brewery")).toEqual({
      abv: null,
      brewery: "Just brewery",
      style: "",
    });
  });

  it("uses style heuristic when last part is short enough", () => {
    expect(parseDescription("Pivovar ABC, Dry Stout")).toMatchObject({
      brewery: "Pivovar ABC",
      style: "Dry Stout",
    });
  });

  it("does not apply style heuristic when last part is too long", () => {
    const desc = "Pivovar ABC, This is a really long last part that exceeds forty characters";
    expect(parseDescription(desc)).toMatchObject({
      brewery: desc,
      style: "",
    });
  });

  it("detects style keyword in a middle part (Batalion case)", () => {
    expect(
      parseDescription(
        "9,3% alc. piv. Haksna, Ostrava, Stout s laktozou, malinami a vanilkou",
      ),
    ).toEqual({
      abv: 9.3,
      brewery: "Haksna, Ostrava",
      style: "Stout s laktozou, malinami a vanilkou",
    });
  });

  it("detects Czech style keyword (světlý ležák)", () => {
    expect(parseDescription("Pivovar XYZ, světlý ležák")).toMatchObject({
      brewery: "Pivovar XYZ",
      style: "světlý ležák",
    });
  });

  it("cuts the serving size before splitting on commas (Pavillon case)", () => {
    // "0,25l" used to split into "0" and "25l", making "25l" the style and swallowing the real
    // one into the brewery.
    expect(
      parseDescription(
        "5,9% alc. piv. Fenetra, Potštejn, Rustical Wild Sour Ale, 0,25l",
      ),
    ).toEqual({
      abv: 5.9,
      brewery: "Fenetra, Potštejn",
      style: "Rustical Wild Sour Ale",
    });
  });

  it("detects a style keyword past the second word", () => {
    // The length-capped last-part fallback refuses styles this long, so only the keyword scan
    // can find them.
    expect(
      parseDescription("Pivovar ABC, Praha, Rustical Wild Sour Ale s malinami a vanilkou"),
    ).toMatchObject({
      brewery: "Pivovar ABC, Praha",
      style: "Rustical Wild Sour Ale s malinami a vanilkou",
    });
  });

  it("reads an ABV with a space after its decimal comma and no 'alc' (Juniper Dryad case)", () => {
    // Left in, "6, 2%" split into "6" and "2% Sibeeria/..." and the brewery came out as
    // "6, 2% Sibeeria/Čierny Kameň".
    expect(parseDescription("6, 2% Sibeeria/Čierny Kameň, West coast IPA w/ juniper")).toEqual({
      abv: 6.2,
      brewery: "Sibeeria/Čierny Kameň",
      style: "West coast IPA w/ juniper",
    });
  });

  it("keeps the style out of the brewery when its keyword is not the first word (Kasteel case)", () => {
    expect(
      parseDescription(
        "8% alc. piv. Van Honsebrouck, Ingelmunster, Západní Flandry, višňový Belgian Dark Strong ALE, 0,33l",
      ),
    ).toEqual({
      abv: 8,
      brewery: "Van Honsebrouck, Ingelmunster, Západní Flandry",
      style: "višňový Belgian Dark Strong ALE",
    });
    expect(
      parseDescription("7% alc piv. Van Honsebrouck, Ingelmunster, Západní Flandry, Tropical Fruit Ale, 0,25l"),
    ).toEqual({
      abv: 7,
      brewery: "Van Honsebrouck, Ingelmunster, Západní Flandry",
      style: "Tropical Fruit Ale",
    });
  });

  it("keeps flavors listed ahead of the style out of the brewery (Nebuď Kyselej case)", () => {
    expect(
      parseDescription("5,4% alc. piv. Blud, Olomouc, Black Currant, Raspberry, Blackberry Sour Ale"),
    ).toEqual({
      abv: 5.4,
      brewery: "Blud, Olomouc",
      style: "Black Currant, Raspberry, Blackberry Sour Ale",
    });
  });

  it("never takes the first part for a flavor, even when it names a fruit", () => {
    expect(parseDescription("Mango, Raspberry, Sour Ale")).toMatchObject({
      brewery: "Mango",
      style: "Raspberry, Sour Ale",
    });
  });

  it("cuts a volume with a space after its decimal comma (Ename case)", () => {
    expect(parseDescription("5,5% alc. piv. Roman, Východní Flandry, Belgian Fruit Ale, 0, 33l")).toEqual({
      abv: 5.5,
      brewery: "Roman, Východní Flandry",
      style: "Belgian Fruit Ale",
    });
  });

  it("leaves no style when the description is only a brewery and a volume", () => {
    expect(parseDescription("jablkohruškový 0,33l")).toEqual({
      abv: null,
      brewery: "jablkohruškový",
      style: "",
    });
  });
});
