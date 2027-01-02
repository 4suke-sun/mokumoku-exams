import { describe, expect, it } from "vitest";
import { siteVerificationBody } from "./site-verification.ts";

const NAME = "google0000000000000000.html";

describe("siteVerificationBody", () => {
  it("設定した名前の経路を開くと_確認の中身を返す", () => {
    expect(siteVerificationBody(`/${NAME}`, NAME)).toBe(`google-site-verification: ${NAME}`);
  });

  it("未設定か別の経路では_何も返さない", () => {
    expect(siteVerificationBody(`/${NAME}`, undefined)).toBeNull();
    expect(siteVerificationBody(`/${NAME}`, "")).toBeNull();
    expect(siteVerificationBody("/google9.html", NAME)).toBeNull();
    expect(siteVerificationBody(`/exams/${NAME}`, NAME)).toBeNull();
  });

  it("確認のファイルの形でない値を設定すると_その経路を開かない", () => {
    for (const bad of ["admin", "api/me", "google.html", "<script>.html"]) {
      expect(siteVerificationBody(`/${bad}`, bad), bad).toBeNull();
    }
  });
});
