import { describe, expect, it } from "vitest";
import { isReleaseSharePath, isReleaseVersion, releaseCardPath, releasePagePath } from "./release-path.ts";

describe("isReleaseVersion", () => {
  it.each(["v0.96.0", "v1.2.3", "v0.0.0", "v10.20.30", "v999999.999999.999999"])("版の形_真_%s", (value) => {
    expect(isReleaseVersion(value)).toBe(true);
  });

  it.each([
    "",
    "0.96.0",
    "V0.96.0",
    "v0.96",
    "v01.2.3",
    "v1.02.3",
    "v1.2.03",
    "v1.2.3.4",
    "v1.2.3 ",
    "v1.2.x",
    "v1000000.0.0",
  ])("版の形でない_偽_%s", (value) => {
    expect(isReleaseVersion(value)).toBe(false);
  });
});

describe("経路の組み立て", () => {
  it("版_公開ページとカード画像の経路を返す", () => {
    expect(releasePagePath("v0.96.0")).toBe("/release-notes/v0.96.0");
    expect(releaseCardPath("v0.96.0")).toBe("/release-notes/v0.96.0/card");
  });
});

describe("isReleaseSharePath", () => {
  it.each(["/release-notes/v0.96.0", "/release-notes/v0.96.0/card"])("公開ページとカード画像_真_%s", (path) => {
    expect(isReleaseSharePath(path)).toBe(true);
  });

  it.each([
    "/release-notes",
    "/release-notes/",
    "/release-notes/v0.96.0/",
    "/release-notes/v0.96.0/card/",
    "/release-notes/v0.96.0/other",
    "/release-notes/sample",
    "/release-notes/v01.2.3",
    "/release-notes/v0.96.0%2fcard",
    "/release-notes/v0.96.0/../help",
    "/x/release-notes/v0.96.0",
    "/release-notes/v0.96.0\\card",
  ])("似た経路_偽_%s", (path) => {
    expect(isReleaseSharePath(path)).toBe(false);
  });
});
