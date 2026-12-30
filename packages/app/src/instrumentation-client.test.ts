import { describe, expect, it } from "vitest";
import { z } from "zod";
import "./instrumentation-client";

describe("ブラウザの起動時の設定", () => {
  it("読み込んだあと_Zodはコードの組み立てを使わない", () => {
    expect(z.config().jitless).toBe(true);
  });
});
