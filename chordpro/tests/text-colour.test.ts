import assert from "node:assert/strict";
import test from "node:test";
import { Song } from "../../db-common/Song";
import { ChordProDocument, getChordSystem } from "../chordpro_base";
import { hasInstructionTextColours, Instructions } from "../chordpro_instructions";
import { projectDisplaySequence } from "../render/display-plan";
import { formatTextColourInstruction, readableTextColour, textColourPalette, textColourToHex } from "../text-colour";
import { DEFAULT_TEXT_COLOUR_CONTRAST, normalizeTextColourContrast } from "../../common/text-colour-contrast";
import { moveColourRange, newColourRange, placeColourDot, placeHandles, replaceColourRange } from "../instructions-colour-rail";

const system = getChordSystem("G");

test("source directives survive a save next to comments, before TAB and at the end", () => {
  const source = [
    "{textcolour:red}",
    "{textcolour:blue}",
    "{choruscolour:yellow}",
    "{comment:Now}",
    "{soc:Chorus}",
    "First",
    "{textcolour}",
    "Second",
    "{eoc}",
    "{tabcolour:green}",
    "{sot}",
    "E|---",
    "{tabcolour:red}",
    "{eot}",
    "{transpose:2}",
    "{tabcolour}",
  ].join("\n");
  const roundTrip = new ChordProDocument(system, new ChordProDocument(system, source).generateDocument());
  const saved = roundTrip.generateDocument();
  assert.match(saved, /\{textcolour:red\}\n\{textcolour:blue\}\n\{choruscolour:yellow\}\n\{comment:Now\}/);
  assert.match(saved, /\{transpose:2\}\n\{tabcolour\}\n$/);
  assert.deepEqual(
    roundTrip.lines.map((line) => [line.lyrics, roundTrip.textColours().get(line)]),
    [
      ["Now", "blue"],
      ["First", "yellow"],
      ["Second", "blue"],
      ["E|---", "green"],
      ["{tabcolour:red}", "green"],
    ]
  );
});

const source = "{soc:Chorus}\n{textcolour:blue}\nFirst\nSecond\n{eoc}";

test("the playlist indicator detects saved colour switches and ranges", () => {
  const legacy = [formatTextColourInstruction("red"), "Chorus", formatTextColourInstruction("")].join("\n");
  const document = new ChordProDocument(system, source);
  const instructions = new Instructions();
  instructions.parse("Chorus", document);
  instructions.setColourRanges(document, [{ from: 0, to: 1, colour: "#3578da" }]);

  assert.equal(hasInstructionTextColours(legacy), true);
  assert.equal(hasInstructionTextColours(JSON.stringify(legacy).slice(1, -1)), true);
  assert.equal(hasInstructionTextColours(instructions.format()), true);
  assert.equal(hasInstructionTextColours(["Chorus", "{textcolour:blue}", formatTextColourInstruction("")].join("\n")), false);
  assert.equal(hasInstructionTextColours('# pp-colour-ranges/1 [[0,1,"invalid"]]'), false);
});

test("playlist colour changes and restores apply in order to repeated sections", () => {
  const document = new ChordProDocument(system, source);
  const instructions = new Instructions();
  const text = ["Chorus", formatTextColourInstruction("red"), "Chorus", formatTextColourInstruction(""), "Chorus"].join("\n");
  instructions.parse(text, document);
  assert.equal(instructions.format(), text);
  const sequence = (useTextColours: boolean) =>
    projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL", useTextColours }).lines;
  assert.deepEqual(
    sequence(true).map((entry) => entry.textColour),
    ["blue", "blue", "red", "red", "blue", "blue"]
  );
  assert.deepEqual(
    sequence(true).map((entry) => entry.instructionIndex),
    [0, 0, 2, 2, 4, 4]
  );
  assert.ok(sequence(false).every((entry) => entry.textColour === undefined));
  assert.deepEqual(
    new Song(source, "G").ProjectionSections(text, true).map((section) => section.sourceRows?.map((row) => row.textColour)),
    [
      ["blue", "blue"],
      ["red", "red"],
      ["blue", "blue"],
    ]
  );
});

test("FULL and FIRST_LINE show the instructions' colours, the other modes keep the song's own", () => {
  const document = new ChordProDocument(system, source);
  const instructions = new Instructions();
  instructions.parse(["Chorus", formatTextColourInstruction("red"), "Chorus"].join("\n"), document);
  const colours = (instructionsMode: "" | "COMMENT" | "FIRST_LINE") =>
    projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode, useTextColours: true })
      .lines.filter((entry) => !entry.line.isComment)
      .map((entry) => entry.textColour);
  assert.deepEqual(colours(""), ["blue", "blue"]);
  // The red pass differs from the first one, so it is not collapsed.
  assert.deepEqual(colours("FIRST_LINE"), ["blue", "blue", "red", "red"]);
  assert.ok(colours("COMMENT").every((colour) => colour === "blue"));

  const ranged = new Instructions();
  ranged.parse("Chorus 2x", document);
  ranged.setColourRanges(document, [{ from: 3, to: 4, colour: "red" }]);
  const rangedColours = (instructionsMode: "" | "FIRST_LINE") =>
    projectDisplaySequence({ document, readOnly: true, instructions: ranged, instructionsMode, useTextColours: true }).lines.map(
      (entry) => entry.textColour
    );
  assert.ok(!rangedColours("").includes("red"));
  assert.deepEqual(rangedColours("FIRST_LINE"), ["blue", "blue", "blue", "red"]);
  const colourOnly = new Instructions();
  colourOnly.parse(formatTextColourInstruction("red"), document);
  assert.ok(
    !projectDisplaySequence({ document, readOnly: true, instructions: colourOnly, instructionsMode: "", useTextColours: true })
      .lines.map((entry) => entry.textColour)
      .includes("red")
  );
});

test("a repeat collapsed to its first line keeps its pass's colour", () => {
  const document = new ChordProDocument(system, source);
  const instructions = new Instructions();
  instructions.parse(["Chorus", formatTextColourInstruction("red"), "Chorus", "softly", "Chorus"].join("\n"), document);
  const lines = projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FIRST_LINE", useTextColours: true }).lines.filter(
    (entry) => !entry.line.isComment
  );
  assert.deepEqual(
    lines.map((entry) => [entry.role, entry.textColour]),
    [
      ["section", "blue"],
      ["section", "blue"],
      ["section", "red"],
      ["section", "red"],
      ["ellipsis", "red"],
    ]
  );
});

test("a colour-only list preserves the song's order", () => {
  const colour = formatTextColourInstruction("red");
  const song = new Song(source, "G");
  assert.equal(song.ProjectionSections(colour).length, 1);
  assert.deepEqual(
    song.ProjectionSections(colour, true)[0]?.sourceRows?.map((row) => row.textColour),
    ["red", "red"]
  );
});

test("the rail exposes both passes and keeps different colour patterns distinct after save", () => {
  const document = new ChordProDocument(system, "{soc:Chorus}\nFirst\nSecond\n{eoc}");
  const instructions = new Instructions();
  instructions.parse("Chorus 2x", document);
  const preview = (current: Instructions) =>
    projectDisplaySequence({
      document,
      readOnly: true,
      instructions: current,
      instructionsMode: "FULL",
      colourEditing: true,
      useTextColours: true,
    }).lines;
  assert.deepEqual(
    preview(instructions).map((line) => [line.line.lyrics, line.instructionColourRow]),
    [
      ["First", 0],
      ["Second", 1],
      ["First", 2],
      ["Second", 3],
    ]
  );
  instructions.setColourRanges(document, [{ from: 3, to: 4, colour: "red" }]);
  assert.equal(instructions.items.length, 2);
  const loaded = new Instructions();
  loaded.parse(instructions.format(), document);
  assert.deepEqual(
    loaded.items.map((item) => item.multiplier),
    [1, 1]
  );
  assert.deepEqual(
    preview(loaded).map((line) => line.textColour),
    [undefined, undefined, undefined, "red"]
  );
  loaded.setColourRanges(document, [
    { from: 1, to: 2, colour: "red" },
    { from: 3, to: 4, colour: "red" },
  ]);
  assert.deepEqual(
    loaded.items.map((item) => item.multiplier),
    [2]
  );
});

test("reordering sections recomputes global ranges without carrying colour to intervening lyrics", () => {
  const source = "{sov:Verse 1}\nA\nB\n{eov}\n{soc:Chorus}\nC\nD\n{eoc}\n{sob:Bridge}\nE\nF\n{eob}";
  const document = new ChordProDocument(system, source);
  const instructions = new Instructions();
  instructions.parse("Verse 1\nChorus\nBridge", document);
  instructions.setColourRanges(document, [{ from: 1, to: 3, colour: "blue" }]);
  instructions.items.splice(1, 0, instructions.items.pop()!);
  assert.deepEqual(instructions.colourRanges(), [
    { from: 1, to: 2, colour: "blue" },
    { from: 4, to: 5, colour: "blue" },
  ]);
  const song = new Song(source, "G");
  assert.deepEqual(
    song.ProjectionSections(instructions.format(), true).map((section) => section.sourceRows?.map((row) => row.textColour)),
    [
      [undefined, "blue"],
      [undefined, undefined],
      ["blue", undefined],
    ]
  );
});

test("an unsectioned song can use the rail without gaining a performance order", () => {
  const document = new ChordProDocument(system, "First\nSecond\nThird");
  const instructions = new Instructions();
  const project = () =>
    projectDisplaySequence({ document, readOnly: true, instructions, instructionsMode: "FULL", colourEditing: true, useTextColours: true }).lines;
  assert.deepEqual(
    project().map((entry) => entry.instructionColourRow),
    [0, 1, 2]
  );
  instructions.setColourRanges(document, [{ from: 1, to: 3, colour: "red" }]);
  assert.deepEqual(
    project().map((entry) => entry.textColour),
    [undefined, "red", "red"]
  );
  assert.equal(new Song(document.generateDocument(), "G").ProjectionSections(instructions.format(), true).length, 1);
});

test("intersecting or moving bands preserves untouched portions", () => {
  const ranges = [{ from: 0, to: 6, colour: "red" }];
  const covered = replaceColourRange(ranges, undefined, { from: 2, to: 4, colour: "blue" });
  assert.deepEqual(covered, [
    { from: 0, to: 2, colour: "red" },
    { from: 2, to: 4, colour: "blue" },
    { from: 4, to: 6, colour: "red" },
  ]);
  assert.deepEqual(replaceColourRange(covered, 1, { from: 4, to: 5, colour: "blue" }), [
    { from: 0, to: 2, colour: "red" },
    { from: 4, to: 5, colour: "blue" },
    { from: 5, to: 6, colour: "red" },
  ]);
});

test("a new band avoids both touching colours as it grows", () => {
  const existing = [
    { from: 0, to: 2, colour: textColourPalette.yellow.toUpperCase() },
    { from: 4, to: 6, colour: textColourPalette.red },
  ];
  assert.equal(newColourRange(existing, 2, 3).colour, textColourPalette.red);
  const touchingBoth = newColourRange(existing, 2, 4);
  assert.equal(touchingBoth.colour, textColourPalette.orange);
  assert.equal(replaceColourRange(existing, undefined, touchingBoth).length, 3);
  assert.equal(newColourRange(existing, 1, 2).colour, textColourPalette.red);
});

test("a custom colour can be reopened in the picker after a round trip", () => {
  const document = new ChordProDocument(system, "First\nSecond");
  const instructions = new Instructions();
  instructions.setColourRanges(document, [{ from: 0, to: 1, colour: "#713fa0" }]);
  const loaded = new Instructions();
  loaded.parse(instructions.format(), document);
  assert.equal(textColourToHex(loaded.colourRanges()[0].colour), "#713fa0");
  assert.equal(textColourToHex("#Fa0"), "#ffaa00");
});

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const relativeLuminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrastRatio = (a: string, b: string) => {
  const [x, y] = [relativeLuminance(a) + 0.05, relativeLuminance(b) + 0.05];
  return Math.max(x, y) / Math.min(x, y);
};
/** HSL saturation, 0–1. */
const saturation = (hex: string) => {
  const values = channels(hex).map((value) => value / 255);
  const [max, min] = [Math.max(...values), Math.min(...values)];
  const lightness = (max + min) / 2;
  return max === min ? 0 : (max - min) / (1 - Math.abs(2 * lightness - 1));
};

test("the contrast correction preserves an already readable colour", () => {
  assert.equal(readableTextColour("#ffff00", "#000"), "#ffff00");
  assert.equal(readableTextColour("#ffff00", "rgb(0, 0, 0)"), "#ffff00");
  assert.equal(readableTextColour("#ffff00", "rgba(255, 255, 255, 0)", true), "#ffff00");
  assert.equal(readableTextColour("#e6b800", "#000", true, 7), "#e6b800");
});

test("the contrast correction reaches the target with every palette colour on black and white", () => {
  for (const target of [3, 4.5, 7, 10, 12])
    for (const colour of Object.values(textColourPalette))
      for (const background of ["#000000", "#ffffff"]) {
        const result = readableTextColour(colour, background, background === "#000000", target)!;
        assert.ok(contrastRatio(result, background) >= target, `${colour} on ${background} at ${target}: ${result}`);
      }
});

test("the contrast correction keeps the hue saturated instead of fading it", () => {
  for (const colour of Object.values(textColourPalette)) {
    const light = readableTextColour(colour, "#000", true, 7)!;
    const dark = readableTextColour(colour, "#fff", false, 7)!;
    assert.ok(saturation(light) >= 0.7 * saturation(colour), `${colour} on black: ${light}`);
    assert.ok(saturation(dark) >= 0.7 * saturation(colour), `${colour} on white: ${dark}`);
  }
  // Yellow darkened for a white background stays yellow (red ≈ green, little blue).
  const [r, g, b] = channels(readableTextColour("#ffff00", "#fff", false, 4.5)!);
  assert.ok(Math.abs(r - g) <= 0.15 * r && b < 0.2 * r, `${r},${g},${b}`);
});

test("an unreachable contrast takes the direction that gets closest", () => {
  // Mid grey: black reaches about 4.7:1, white less; neither reaches 7.
  assert.equal(readableTextColour("#3578da", "#777777", false, 7), "#000000");
});

test("the contrast target defaults to the saved setting and is kept in range", () => {
  assert.equal(readableTextColour("#3578da", "#000", true), readableTextColour("#3578da", "#000", true, DEFAULT_TEXT_COLOUR_CONTRAST));
  assert.equal(normalizeTextColourContrast(undefined), DEFAULT_TEXT_COLOUR_CONTRAST);
  assert.equal(normalizeTextColourContrast("abc"), DEFAULT_TEXT_COLOUR_CONTRAST);
  assert.equal(normalizeTextColourContrast(1), 3);
  assert.equal(normalizeTextColourContrast(30), 12);
  assert.equal(normalizeTextColourContrast(6.8), 7);
  assert.equal(normalizeTextColourContrast("5.5"), 5.5);
});

test("moving a range keeps its length and stays within the rows", () => {
  const range = { from: 2, to: 5, colour: "red" };
  assert.deepEqual(moveColourRange(range, 3, 10), { from: 5, to: 8, colour: "red" });
  assert.deepEqual(moveColourRange(range, -5, 10), { from: 0, to: 3, colour: "red" });
  assert.deepEqual(moveColourRange(range, 6, 10), { from: 7, to: 10, colour: "red" });
});

test("touching ranges pull their handles a little apart and split the grab area", () => {
  const places = placeHandles(
    [
      { kind: "start", edge: 0, bandHeight: 20 },
      { kind: "end", edge: 20, bandHeight: 20 },
      { kind: "start", edge: 22, bandHeight: 40 },
      { kind: "end", edge: 62, bandHeight: 40 },
    ],
    10.8,
    12
  );
  assert.deepEqual(
    places.map(({ at }) => at),
    [0, 15, 27, 62]
  );
  // The end and the start meet halfway between their dots.
  assert.equal(places[1].down, 6);
  assert.equal(places[2].up, 6);
  // Far from any other handle: the full reach.
  assert.deepEqual(places[3], { at: 62, up: 10.8, down: 10.8 });
  // A one-row range is never pulled past its middle.
  assert.deepEqual(
    placeHandles(
      [
        { kind: "end", edge: 10, bandHeight: 4 },
        { kind: "start", edge: 10, bandHeight: 4 },
      ],
      10.8,
      12
    ).map(({ at }) => at),
    [8, 12]
  );
});

test("the colour dot shrinks until the handles leave too little room for separate dots", () => {
  // Room enough: the full size, in the middle.
  assert.deepEqual(placeColourDot(10, 60, 7, 21), { centre: 35, size: 21, fits: true });
  // Little room: as large as the room allows.
  assert.deepEqual(placeColourDot(16, 26, 7, 21), { centre: 21, size: 10, fits: true });
  assert.deepEqual(placeColourDot(16, 23, 7, 21), { centre: 19.5, size: 7, fits: true });
  // The compact marker takes over below the minimum.
  assert.deepEqual(placeColourDot(18, 20, 7, 21), { centre: 19, size: 7, fits: false });
});

test("a colour drag's preview copy leaves the instructions alone", () => {
  const document = new ChordProDocument(system, source);
  const instructions = new Instructions();
  instructions.parse("Chorus 2x", document);
  instructions.setColourRanges(document, [{ from: 0, to: 1, colour: "red" }]);
  const before = instructions.format();
  const preview = instructions.withColourRanges(document, [{ from: 2, to: 4, colour: "green" }]);
  assert.deepEqual(preview.colourRanges(document), [{ from: 2, to: 4, colour: "green" }]);
  assert.equal(instructions.format(), before);
  assert.deepEqual(instructions.colourRanges(document), [{ from: 0, to: 1, colour: "red" }]);
});
