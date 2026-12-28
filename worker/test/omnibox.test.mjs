import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const code = fs.readFileSync(new URL("../../extension/omnibox.js", import.meta.url), "utf8");
const context = {};
vm.createContext(context);
vm.runInContext(code, context);
const parse = (input) => JSON.parse(JSON.stringify(context.AISahOmnibox.parseOmniboxInput(input)));

test("omnibox parses claim and cited URL", () => {
  assert.deepEqual(parse("The EU AI Act entered into force on 1 August 2024 https://example.eu/ai-act"), {
    text: "The EU AI Act entered into force on 1 August 2024.",
    citedUrls: ["https://example.eu/ai-act"],
  });
});

test("omnibox keeps uncited claim uncited", () => {
  assert.deepEqual(parse("A senior expert confidently says this is true"), {
    text: "A senior expert confidently says this is true.",
    citedUrls: [],
  });
});

test("omnibox caps and de-duplicates cited URLs", () => {
  const out = parse("Claim with sources https://a.example/x, https://a.example/x https://b.example/y https://c.example/z https://d.example/w https://e.example/v");
  assert.equal(out.citedUrls.length, 4);
  assert.equal(out.citedUrls[0], "https://a.example/x");
});
