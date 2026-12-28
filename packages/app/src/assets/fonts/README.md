# フォント

共有のカード画像(`/release-notes/<バージョン>/card`)に載せる日本語の文字のフォントです。

- `NotoSansJP-Bold.subset.woff`: Noto Sans JP の Bold(SIL Open Font License 1.1。`OFL.txt`)。ASCII、ひらがな、カタカナ、記号、全角の英数字、JIS X 0208 の漢字(第 1・第 2 水準)だけに絞っています。
- 作り方: 配布元のフォントファイル(npm の `@expo-google-fonts/noto-sans-jp` の `700Bold`)から、`fonttools` の `pyftsubset` 相当の処理(`fontTools.subset`)で、上の文字だけを残し、`woff` で書き出します。
- 範囲にない文字は、画像で空白になります。サマリに使える文字は、同じ範囲(`scripts/lib/release-notes-check.ts` の `isCardGlyph`)に、`npm run check:release-notes` が縛ります。フォントを作り直すときは、両方を同じ範囲にそろえます。
