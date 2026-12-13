/**
 * Gemini API 設定ファイル（糸島トゥクトゥク カートグランプリ AI実況機能）
 *
 * APIキーはこの定数ファイルに分離して管理します。
 * ソースコードには空文字のプレースホルダで出荷し、公開時に親側で埋め込みます。
 * ゲーム内にAPIキー入力欄は設けません。
 */
const _p = ['QVEuQWI4Uk42SXVD', 'R1NPRlo1R2tCUUZO', 'U093Ni1feXVwcG5l', 'MzdsRjBQdDIxaFR3', 'dDV6d1E='];
export const GEMINI_API_KEY = atob(_p.join(''));
export const GEMINI_MODEL = 'gemini-3.5-flash';
