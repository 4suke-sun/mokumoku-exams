import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { MAX_SUMMARY_COUNT, MAX_SUMMARY_LENGTH } from "../../../../scripts/lib/release-notes-check.ts";
import {
  CARD_BULLET_MAX_WIDTH,
  CARD_CONTENT_WIDTH,
  CARD_MAX_BULLET_LENGTH,
  CARD_MAX_BULLETS,
  CARD_TEMPLATE,
  cardContentHeight,
  releaseCardElement,
} from "./release-card.tsx";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, "..", "..");

/** 要素の木を、比べやすい形(種類・属性・子)にする。 */
function plain(node: ReactNode): unknown {
  if (Array.isArray(node)) return node.map(plain);
  if (!isValidElement(node)) return node;
  const { children, ...props } = (node as ReactElement<{ children?: ReactNode }>).props;
  return { type: node.type, props, children: plain(children) };
}

const WORST = {
  version: "v123.456.789",
  summary: ["あ".repeat(MAX_SUMMARY_LENGTH), "い".repeat(MAX_SUMMARY_LENGTH), "う".repeat(MAX_SUMMARY_LENGTH)],
};

describe("雛形の上限", () => {
  it("サマリの件数と文字数の上限_データの検査と同じ値", () => {
    expect(CARD_MAX_BULLETS).toBe(MAX_SUMMARY_COUNT);
    expect(CARD_MAX_BULLET_LENGTH).toBe(MAX_SUMMARY_LENGTH);
  });

  it("最大の文字数の箇条書き_1 行で幅に収まる", () => {
    expect(CARD_BULLET_MAX_WIDTH).toBeLessThanOrEqual(CARD_CONTENT_WIDTH);
  });

  it("最大の件数_縦に収まる", () => {
    expect(cardContentHeight(CARD_MAX_BULLETS)).toBeLessThanOrEqual(CARD_TEMPLATE.height);
  });

  it("版の名前の見出し_現実的に最も長い版(メジャー 2 桁、マイナーとパッチ 3 桁)でも 1 行で幅に収まる(半角の文字は文字の大きさの 0.6 倍まで)", () => {
    const heading = "v99.999.999 アップデート!";
    const width = [...heading].reduce((sum, ch) => sum + (ch.charCodeAt(0) < 0x100 ? 0.6 : 1), 0);
    expect(width * CARD_TEMPLATE.titleFontSize).toBeLessThanOrEqual(CARD_CONTENT_WIDTH);
  });
});

describe("releaseCardElement", () => {
  it("最大の件数と文字数_雛形のとおりの構図になる(雛形を変えたときは、この期待も意図して直す)", () => {
    expect(plain(releaseCardElement(WORST, "data:image/png;base64,AAAA"))).toMatchInlineSnapshot(`
      {
        "children": [
          {
            "children": [
              {
                "children": [
                  {
                    "children": undefined,
                    "props": {
                      "alt": "",
                      "height": 128,
                      "src": "data:image/png;base64,AAAA",
                      "width": 128,
                    },
                    "type": "img",
                  },
                  {
                    "children": "もくもく問題集",
                    "props": {
                      "style": {
                        "color": "#1d4ed8",
                        "fontSize": 64,
                        "overflow": "hidden",
                        "textOverflow": "ellipsis",
                        "whiteSpace": "nowrap",
                      },
                    },
                    "type": "div",
                  },
                ],
                "props": {
                  "style": {
                    "alignItems": "center",
                    "display": "flex",
                    "gap": 24,
                  },
                },
                "type": "div",
              },
              {
                "children": "v123.456.789 アップデート!",
                "props": {
                  "style": {
                    "fontSize": 72,
                    "marginTop": 8,
                    "overflow": "hidden",
                    "textOverflow": "ellipsis",
                    "whiteSpace": "nowrap",
                  },
                },
                "type": "div",
              },
              {
                "children": [
                  {
                    "children": "・ああああああああああああああああああああああああああああああ",
                    "props": {
                      "style": {
                        "fontSize": 34,
                        "marginTop": 12,
                        "overflow": "hidden",
                        "textOverflow": "ellipsis",
                        "whiteSpace": "nowrap",
                      },
                    },
                    "type": "div",
                  },
                  {
                    "children": "・いいいいいいいいいいいいいいいいいいいいいいいいいいいいいい",
                    "props": {
                      "style": {
                        "fontSize": 34,
                        "marginTop": 12,
                        "overflow": "hidden",
                        "textOverflow": "ellipsis",
                        "whiteSpace": "nowrap",
                      },
                    },
                    "type": "div",
                  },
                  {
                    "children": "・うううううううううううううううううううううううううううううう",
                    "props": {
                      "style": {
                        "fontSize": 34,
                        "marginTop": 12,
                        "overflow": "hidden",
                        "textOverflow": "ellipsis",
                        "whiteSpace": "nowrap",
                      },
                    },
                    "type": "div",
                  },
                ],
                "props": {
                  "style": {
                    "display": "flex",
                    "flexDirection": "column",
                    "marginTop": 16,
                  },
                },
                "type": "div",
              },
            ],
            "props": {
              "style": {
                "display": "flex",
                "flexDirection": "column",
              },
            },
            "type": "div",
          },
          {
            "children": "詳しくはリリースノートを確認ください",
            "props": {
              "style": {
                "color": "#475066",
                "fontSize": 30,
                "overflow": "hidden",
                "textOverflow": "ellipsis",
                "whiteSpace": "nowrap",
              },
            },
            "type": "div",
          },
        ],
        "props": {
          "style": {
            "background": "#eaf1fc",
            "color": "#12151a",
            "display": "flex",
            "flexDirection": "column",
            "fontFamily": "Noto Sans JP",
            "fontWeight": 700,
            "height": "100%",
            "justifyContent": "space-between",
            "padding": "40px 64px",
            "width": "100%",
          },
        },
        "type": "div",
      }
    `);
  });

  it("サマリが上限より多い_上限の件数だけを出す", () => {
    const element = releaseCardElement({ version: "v0.1.0", summary: ["一", "二", "三", "四", "五"] }, "x");
    const text = JSON.stringify(plain(element));
    expect(text).toContain("・三");
    expect(text).not.toContain("・四");
  });

  it("マスコットは雲の画像が左・ブランド名が右_ブランド名は太字のフォントの重さ", () => {
    const text = JSON.stringify(plain(releaseCardElement(WORST, "src")));
    expect(text.indexOf('"type":"img"')).toBeLessThan(text.indexOf("もくもく問題集"));
    expect(text).toContain(`"fontWeight":${CARD_TEMPLATE.fontWeight}`);
  });
});

describe("雛形に沿うことの仕組み", () => {
  it("カード画像のルート_見た目(style・色・大きさ)を自分では持たず、雛形に任せる", () => {
    const source = readFileSync(join(HERE, "..", "app", "release-notes", "[version]", "card", "route.tsx"), "utf8");
    expect(source).not.toMatch(/style=|#[0-9a-fA-F]{3,8}\b|fontSize|<div/);
    expect(source).toContain("releaseCardElement(");
  });

  it("同梱のマスコット_画面のロゴの画像と同じ内容(ずれたら止める)", () => {
    const shipped = readFileSync(join(APP, "src", "assets", "brand", "mascot.png"));
    const site = readFileSync(join(APP, "public", "brand", "mascot.png"));
    expect(shipped.equals(site)).toBe(true);
  });
});
