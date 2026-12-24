// The pictures planned for a song's projection, kept in its instructions as one line:
//   # pp-pictures/1 [[[fingerprint, name], …], [[section, pass, picture], …]]
// The pictures themselves never travel with the song: they are named by their fingerprint
// (common/image-fingerprint.ts), which every device looks up among its own ones. `section`
// is empty for the whole song, `pass` 0 for every time the section sounds, otherwise its
// n-th time, and `picture` an index into the list before it.

import { isImageFingerprint, type PlannedPicture } from "../common/image-fingerprint";

export type { PlannedPicture };

export interface PictureUse {
  /** Empty: the whole song. */
  readonly section: string;
  /** 1-based; 0: every time the section sounds. */
  readonly pass: number;
  readonly picture: PlannedPicture;
}

/** Where a shown section stands in the order: its name and which time it sounds, also for its repeats. */
export interface SectionPlace {
  readonly name: string;
  readonly pass: number;
  /** How many passes further the next repeat of the same block is. */
  readonly step: number;
}

const picturesPrefix = "# pp-pictures/1 ";
const maxNameLength = 80;

/** What the instructions editor asks its host, which has the picture library. */
export interface InstructionPictureHost {
  /** How a planned picture stands on this device. */
  view(picture: PlannedPicture): { readonly src?: string; readonly state: "loading" | "found" | "unsure" | "missing" };
  /** The user wants to change the picture of a section (empty: of the whole song). */
  edit(target: InstructionPictureTarget): void;
  /** Called with the pictures whenever the list is loaded or they are changed. */
  changed(uses: readonly PictureUse[]): void;
}

export interface InstructionPictureTarget {
  readonly section: string;
  /** How many times the section sounds in the instructions. */
  readonly passes: number;
  /** The time clicked on, when it has a picture of its own. */
  readonly pass?: number;
}

/** Lines the app keeps its own data in; one of a newer version is kept as it is and never shown. */
export function isInstructionData(line: string): boolean {
  return /^# pp-[a-z][a-z-]*\/\d+(?: |$)/.test(line);
}

const sameSection = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

export function readInstructionPictures(line: string): PictureUse[] | undefined {
  if (!line.startsWith(picturesPrefix)) return;
  try {
    const data: unknown = JSON.parse(line.slice(picturesPrefix.length));
    if (!Array.isArray(data) || !Array.isArray(data[0]) || !Array.isArray(data[1])) return;
    const pictures = data[0].map((entry): PlannedPicture | undefined => {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isImageFingerprint(entry[0])) return;
      return { reference: entry[0], name: typeof entry[1] === "string" ? entry[1] : "" };
    });
    let uses: PictureUse[] = [];
    for (const entry of data[1]) {
      if (!Array.isArray(entry)) continue;
      const [section, pass, index] = entry;
      const picture = typeof index === "number" ? pictures[index] : undefined;
      if (typeof section !== "string" || !Number.isSafeInteger(pass) || pass < 0 || !picture) continue;
      uses = withPicture(uses, section, pass, picture);
    }
    return uses;
  } catch {
    return;
  }
}

export function formatInstructionPictures(uses: readonly PictureUse[]): string {
  const pictures: PlannedPicture[] = [];
  const places = uses.map(({ section, pass, picture }) => {
    let index = pictures.findIndex(({ reference }) => reference === picture.reference);
    if (index < 0) index = pictures.push(picture) - 1;
    return [section, pass, index];
  });
  const list = pictures.map(({ reference, name }) => [reference, name.trim().slice(0, maxNameLength)]);
  return picturesPrefix + JSON.stringify([list, places]);
}

/** The pictures an instruction text plans, without reading its sections. */
export function picturesOfInstructions(text: string | undefined): PictureUse[] {
  if (!text?.includes(picturesPrefix)) return [];
  let uses: PictureUse[] = [];
  for (const line of text.split(/\r?\n/)) uses = readInstructionPictures(line.trim()) ?? uses;
  return uses;
}

/** The picture given to exactly this place, without what it inherits. */
export function ownPicture(uses: readonly PictureUse[], section: string, pass = 0): PlannedPicture | undefined {
  return uses.find((use) => use.pass === pass && sameSection(use.section, section))?.picture;
}

/** Where the picture in effect is given: at this pass, else at the section, else at the whole song. */
export function pictureUseFor(uses: readonly PictureUse[], section?: string, pass?: number): PictureUse | undefined {
  const given = (section: string, pass: number) => uses.find((use) => use.pass === pass && sameSection(use.section, section));
  return (section ? ((pass ? given(section, pass) : undefined) ?? given(section, 0)) : undefined) ?? given("", 0);
}

/** The picture in effect: that of this pass, else of the section, else of the whole song. */
export function pictureFor(uses: readonly PictureUse[], section?: string, pass?: number): PlannedPicture | undefined {
  return pictureUseFor(uses, section, pass)?.picture;
}

export function pictureAt(uses: readonly PictureUse[], place: SectionPlace | undefined, repeat = 0): PlannedPicture | undefined {
  return pictureFor(uses, place?.name, place && place.pass + repeat * place.step);
}

/** How many times the section of this name sounds in the shown order; `times` tells how often a shown section is repeated. */
export function passesOf<T extends { readonly place?: SectionPlace }>(sections: readonly T[], name: string, times: (section: T) => number): number {
  return sections.reduce(
    (most, section) =>
      section.place && sameSection(section.place.name, name)
        ? Math.max(most, section.place.pass + (Math.max(1, times(section)) - 1) * section.place.step)
        : most,
    0
  );
}

/** Gives a place a picture, or with null takes its own one away. */
export function withPicture(uses: readonly PictureUse[], section: string, pass: number, picture: PlannedPicture | null): PictureUse[] {
  // The whole song has no passes
  const place = section ? pass : 0;
  const index = uses.findIndex((use) => use.pass === place && sameSection(use.section, section));
  const rest = uses.filter((_, i) => i !== index);
  if (picture) rest.splice(index < 0 ? rest.length : index, 0, { section, pass: place, picture });
  return rest;
}
