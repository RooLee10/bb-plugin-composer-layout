import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accentColors,
  accentSettings,
  getAccentColor,
  languageSetting,
  normalizeAccentHex,
  selectAccentColor,
  themeAccentFill,
} from "./settings.ts";
import { applyComposerLanguage, getCopy, getLanguage, languageAttribute, testSuggestionText } from "./locale.ts";

test("composer copy defaults to English, switches with the saved language, and cleans up", () => {
  const attributes = new Map();
  const properties = new Map();
  const root = {
    setAttribute: attributes.set.bind(attributes),
    removeAttribute: attributes.delete.bind(attributes),
    style: {
      setProperty: properties.set.bind(properties),
      removeProperty: properties.delete.bind(properties),
    },
  };
  assert.equal(languageSetting.default, getLanguage(undefined));
  assert.deepEqual(languageSetting.options, ["en", "ru"]);
  const cleanupEnglish = applyComposerLanguage(root, getLanguage(undefined));
  assert.equal(attributes.get(languageAttribute), "en");
  assert.equal(properties.get("--composer-layout-send-message"), '"Send a message"');
  cleanupEnglish();
  const cleanupRussian = applyComposerLanguage(root, getLanguage("ru"));
  assert.equal(attributes.get(languageAttribute), "ru");
  assert.equal(properties.get("--composer-layout-send-message"), '"Отправить сообщение"');
  assert.equal(properties.get("--composer-layout-tracking"), '"Отслеживание"');
  cleanupRussian();
  assert.equal(attributes.size, 0);
  assert.equal(properties.size, 0);
});

test("the test card uses localized sample copy and hides a result from another language", () => {
  const english = getCopy(undefined);
  const russian = getCopy("ru");
  assert.match(english.samplePrompt, /Kazan/);
  assert.match(english.sampleAnswer, /Kremlin/);
  assert.match(russian.samplePrompt, /Казани/);
  assert.match(russian.sampleAnswer, /Кремля/);
  const result = { language: "ru", revision: "connection-1", text: "Куда сходить вечером?" };
  assert.equal(testSuggestionText(result, "ru", result.revision), result.text);
  assert.equal(testSuggestionText(result, "en", result.revision), undefined);
  assert.equal(testSuggestionText(result, "ru", "connection-2"), undefined);
});

test("preset IDs and fills stay independent of saved custom color", () => {
  assert.deepEqual(accentColors.map(({ value, fill }) => [value, fill]), [
    ["default", null], ["blue", "#3968C8"], ["green", "#60B554"], ["yellow", "#F1C433"],
    ["pink", "#E876B0"], ["orange", "#E67B2D"], ["purple", "#8753F2"], ["black", "#000000"],
    ["custom", null],
  ]);
  for (const { value, fill } of accentColors.slice(0, -1)) {
    assert.equal(getAccentColor({ "accent-color": value, "accent-custom-color": "#123456" }).fill, fill);
  }
  assert.equal(getAccentColor({ "accent-color": "invalid" }).fill, null);
});

test("legacy red and teal stay readable for migration and retain their actual colors", () => {
  for (const [value, fill] of [["red", "#E5484D"], ["teal", "#12A594"]]) {
    assert.ok(accentSettings["accent-color"].options.includes(value));
    const accent = getAccentColor({ "accent-color": value, "accent-custom-color": "#123456" });
    assert.equal(accent.option.value, "custom");
    assert.equal(accent.fill, fill);
    assert.equal(accent.legacyFill, fill);
    assert.deepEqual(selectAccentColor(accent, "blue", assert.fail), {
      "accent-color": "blue", "accent-custom-color": fill,
    });
  }
});

test("first custom selection copies current accent, then reuses saved custom HEX", () => {
  assert.deepEqual(selectAccentColor(getAccentColor(undefined), "custom", () => "#3968C8"), {
    "accent-color": "custom", "accent-custom-color": "#3968C8",
  });
  const preset = getAccentColor({ "accent-color": "yellow" });
  const custom = selectAccentColor(preset, "custom", assert.fail);
  assert.equal(getAccentColor(custom).fill, "#F1C433");
  assert.deepEqual(selectAccentColor(getAccentColor(custom), "pink", assert.fail), { "accent-color": "pink" });
  const remembered = { ...custom, "accent-color": "pink", "accent-custom-color": "3a83f7" };
  assert.deepEqual(selectAccentColor(getAccentColor(remembered), "custom", assert.fail), { "accent-color": "custom" });
  assert.equal(getAccentColor({ ...remembered, "accent-color": "custom" }).fill, "#3A83F7");
});

test("HEX parsing and SDK validation agree", () => {
  const schema = accentSettings["accent-custom-color"].experimental_schema;
  for (const value of ["3a83f7", "#3A83f7"]) {
    assert.equal(normalizeAccentHex(value), "#3A83F7");
    assert.ok(schema.safeParse(value).success);
  }
  for (const value of ["", "#3A83", "#3A83F77", "3A8gF7", "#3A83F7\n", 123456]) {
    assert.equal(normalizeAccentHex(value), null);
    assert.ok(!schema.safeParse(value).success);
  }
  assert.equal(getAccentColor({ "accent-color": "custom", "accent-custom-color": "invalid" }).fill, themeAccentFill);
});
