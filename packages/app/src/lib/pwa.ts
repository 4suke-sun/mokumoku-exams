/**
 * ブラウザのバーなどの色。ページの背景と同じ色にして、画面となじませる(globals.css の `--bg` の、ライトとダーク。ライトの背景はホワイト)。
 * 端末の設定(ライト / ダーク)で出し分ける。
 */
export const THEME_COLORS = { light: "#ffffff", dark: "#12151a" } as const;

/** 標準の表示の、ブラウザのバーの色(ページの背景と同じ) */
export const STANDARD_THEME_COLORS = { light: "#f4f7fa", dark: "#121a24" } as const;

/** ホーム画面に追加したときの、起動中の背景の色(アイコンの淡い背景にそろえる) */
export const APP_BACKGROUND_COLOR = "#eaf1fc";
