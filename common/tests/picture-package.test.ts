import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPackageManifest, packagedFileName, parsePackageManifest, PicturePackageError } from "../picture-package";

const reference = `1${"a".repeat(70)}`;

test("the manifest gives back the pictures and messages, without what is not valid", () => {
  const picture = {
    file: "images/001 a.jpg",
    name: "a.jpg",
    mimeType: "image/jpeg",
    fit: "stretch",
    fingerprints: [reference],
    references: [reference],
  };
  const messages = [{ message: "egy", at: 1 }];
  assert.deepEqual(parsePackageManifest(formatPackageManifest({ pictures: [picture], messages })), { pictures: [picture], messages });
  const categories = [{ id: "c", name: "Vasárnap", entries: messages }];
  assert.deepEqual(parsePackageManifest(formatPackageManifest({ pictures: [], messages, categories })), { pictures: [], messages, categories });

  const damaged = [
    null,
    3,
    { file: "x" },
    { file: "x.html", mimeType: "text/html" },
    { file: "b", mimeType: "image/png", fingerprints: ["no"], references: 5 },
  ];
  assert.deepEqual(parsePackageManifest(JSON.stringify({ format: "praiseprojector-pictures", version: 1, pictures: damaged })), {
    pictures: [{ file: "b", name: "", mimeType: "image/png" }],
    messages: [],
  });
});

test("another file and a newer package are told apart", () => {
  const problemOf = (text: string) => {
    try {
      parsePackageManifest(text);
    } catch (error) {
      return error instanceof PicturePackageError ? error.problem : error;
    }
    return undefined;
  };
  assert.equal(problemOf("{"), "unknown");
  assert.equal(problemOf("null"), "unknown");
  assert.equal(problemOf('{"format": "other", "version": 1}'), "unknown");
  assert.equal(problemOf('{"format": "praiseprojector-pictures", "version": 2}'), "newer");
});

test("packed pictures have names every system can unpack", () => {
  assert.equal(packagedFileName(0, "Őszi erdő.jpeg", "image/jpeg"), "images/001 Őszi erdő.jpg");
  assert.equal(packagedFileName(11, "../a:b?. .png", "image/png"), "images/012 .._a_b_.png");
  assert.equal(packagedFileName(2, "", "image/svg+xml"), "images/003.svg");
});
