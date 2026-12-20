// Language for the app: the original's strings (lang/*.rc, through @bmx2wav/core) plus the few the
// browser version adds. `L()` reads the language signal, so text redraws when it changes.
import { createSignal } from "solid-js";
import { detectLanguage, setLanguage, sprintf, tPlain, type Language, type StringKey } from "@bmx2wav/core";

export type LanguagePref = "auto" | Language;

const STORAGE_KEY = "bmx2wav-language";

function resolve(pref: LanguagePref): Language {
  return pref === "auto" ? detectLanguage(navigator.language) : pref;
}

const saved = (localStorage.getItem(STORAGE_KEY) ?? "auto") as LanguagePref;
const [languagePref, setLanguagePrefSignal] = createSignal<LanguagePref>(saved);
const [language, setLanguageSignal] = createSignal<Language>(resolve(saved));
setLanguage(resolve(saved));
document.documentElement.lang = resolve(saved);

export { languagePref, language };

export function setLanguagePref(pref: LanguagePref): void {
  localStorage.setItem(STORAGE_KEY, pref);
  const lang = resolve(pref);
  setLanguage(lang);
  document.documentElement.lang = lang;
  setLanguagePrefSignal(pref);
  setLanguageSignal(lang);
}

/** An original string without its menu accelerator, redrawn when the language changes. */
export function L(key: StringKey, ...args: unknown[]): string {
  language();
  return tPlain(key, ...args);
}

/** Strings the original did not have (browser folders, downloads and so on). */
const APP_STRINGS = {
  addFolder: { en: "Add folder...", ja: "フォルダを追加..." },
  addFiles: { en: "Add files...", ja: "ファイルを追加..." },
  addArchive: { en: "Open archive (zip / 7z / rar)...", ja: "アーカイブを開く (zip / 7z / rar)..." },
  archiveNotice: {
    en: "Opened from an archive, read-only. Converted files are kept in the browser; save them with Download or Download all as ZIP.",
    ja: "アーカイブから開いたので読み取り専用です。変換したファイルはブラウザに保持されるので、ダウンロードか「すべて ZIP でダウンロード」で保存して下さい。",
  },
  openingArchive: { en: "Opening %s...", ja: "%s を開いています..." },
  openingArchiveCount: { en: "Opening %s... %d files", ja: "%s を開いています... %d ファイル" },
  archiveFailed: { en: "%s could not be opened.\n\n%s", ja: "%s を開けませんでした。\n\n%s" },
  archiveNoBms: { en: "%s has no BMS files.", ja: "%s に BMS ファイルがありません。" },
  downloadAllZip: { en: "Download all as ZIP", ja: "すべて ZIP でダウンロード" },
  zipping: { en: "Making the ZIP... %d / %d", ja: "ZIP を作成中... %d / %d" },
  dropHere: {
    en: "Drop BMS folders or .zip / .7z / .rar packages here, or use Add folder. Audio files are read from the BMS's folder, so add whole folders.",
    ja: "BMS のフォルダや .zip / .7z / .rar のパッケージをここにドロップするか、「フォルダを追加」を使って下さい。音声ファイルは BMS と同じフォルダから読むので、フォルダごと追加して下さい。",
  },
  dropActive: { en: "Drop to add", ja: "ドロップして追加" },
  readOnlyNotice: {
    en: "This folder is read-only here. Converted files are kept in the browser; save them with Download.",
    ja: "このフォルダはここでは読み取り専用です。変換したファイルはブラウザに保持されるので、ダウンロードで保存して下さい。",
  },
  noFolderApi: {
    en: "This browser cannot write to folders. Converted files are kept here for download.",
    ja: "このブラウザはフォルダに書き込めません。変換したファイルはダウンロード用にここに保持されます。",
  },
  download: { en: "Download", ja: "ダウンロード" },
  downloads: { en: "Converted files", ja: "変換したファイル" },
  downloadsEmpty: { en: "Files that could not be written to a folder appear here.", ja: "フォルダに書き込めなかったファイルがここに表示されます。" },
  clear: { en: "Clear", ja: "クリア" },
  writtenTo: { en: "Written to %s", ja: "%s に書き込みました" },
  keptInBrowser: { en: "Kept in the browser: %s", ja: "ブラウザに保持: %s" },
  afterProcessBrowser: {
    en: "Running a program after conversion only works in the bmx2wav command-line tool. The settings are kept so the same parameter file works there.",
    ja: "変換後のプログラム実行はコマンドライン版 bmx2wav でのみ動作します。同じパラメータファイルが使えるように設定は保持されます。",
  },
  workspacePathHint: {
    en: "Paths start with the added folder's name, like /Songs/log.txt",
    ja: "パスは追加したフォルダ名から始まります（例: /Songs/log.txt）",
  },
  pickFromWorkspace: { en: "Browse", ja: "参照" },
  theme: { en: "Theme", ja: "テーマ" },
  layout: { en: "Layout", ja: "レイアウト" },
  appearance: { en: "Appearance", ja: "外観" },
  ok: { en: "OK", ja: "OK" },
  cancel: { en: "Cancel", ja: "キャンセル" },
  yes: { en: "Yes", ja: "はい" },
  no: { en: "No", ja: "いいえ" },
  close: { en: "Close", ja: "閉じる" },
  copy: { en: "Copy", ja: "コピー" },
  entries: { en: "%d entries", ja: "%d 件" },
  folders: { en: "Folders", ja: "フォルダ" },
  removeFolder: { en: "Remove folder", ja: "フォルダを外す" },
  noEntries: { en: "No BMS files yet", ja: "BMS ファイルはまだありません" },
  parsing: { en: "Reading BMS files...", ja: "BMS ファイルを読み込み中..." },
  about: {
    en: "A port of BMX2WAV 2.2.1 to TypeScript, running in the browser. BMS, BME, BML, PMS and BMSON files are converted to WAV or Ogg Vorbis.",
    ja: "BMX2WAV 2.2.1 を TypeScript に移植し、ブラウザで動くようにしたものです。BMS・BME・BML・PMS・BMSON を WAV または Ogg Vorbis に変換します。",
  },
  original: { en: "Original program", ja: "オリジナル" },
  outputPreview: { en: "Output for the selected BMS", ja: "選択中の BMS での出力先" },
  bmsonTitle: { en: "Convert BMSON to BMS", ja: "BMSON を BMS に変換" },
  bmsonPick: { en: "BMSON file", ja: "BMSON ファイル" },
  bmsonOutput: { en: "Output folder", ja: "出力フォルダ" },
  convert: { en: "Convert", ja: "変換" },
  playbackFailed: { en: "This browser could not play the result.", ja: "このブラウザでは結果を再生できませんでした。" },
  scriptLoadFailed: { en: "The script could not be loaded: %s", ja: "スクリプトを読み込めませんでした: %s" },
  unsavedParameter: { en: "Discard the changes to this parameter?", ja: "このパラメータの変更を破棄しますか?" },
  iniFile: { en: "Parameter file (*.ini)", ja: "パラメータファイル (*.ini)" },
  loadedFrom: { en: "Loaded %s", ja: "%s を読み込みました" },
  keptFiles: { en: "%d files are in the Converted files list for download.", ja: "%d 個のファイルを「変換したファイル」に保持しました。" },
  addToList: { en: "Add to BMS list", ja: "BMS リストに追加" },
  addSelectedToList: { en: "Add selected to BMS list", ja: "選択を BMS リストに追加" },
  searchFolder: { en: "Folder to search", ja: "検索するフォルダ" },
  scriptTools: { en: "Script tools", ja: "スクリプトツール" },
  tool: { en: "Tool", ja: "ツール" },
  toolTarget: { en: "File or folder", ja: "ファイルまたはフォルダ" },
  toolFolder: { en: "Folder", ja: "フォルダ" },
  toolEncodeOgg: { en: "Encode a sound to Ogg", ja: "音声を Ogg にエンコード" },
  toolDecodeWav: { en: "Decode a sound to WAV", ja: "音声を WAV にデコード" },
  toolVolume: { en: "Change the volume of a WAV (or every WAV in a folder)", ja: "WAV の音量を変更（フォルダ内の全 WAV も可）" },
  toolCheckWavs: { en: "Check the sounds of a folder", ja: "フォルダ内の音声をチェック" },
  toolConvertFolder: { en: "Make the missing WAV / Ogg of every sound in a folder", ja: "フォルダ内の全音声の足りない WAV / Ogg を作成" },
  oggQuality: { en: "Ogg quality (-0.1 to 1.0)", ja: "Ogg の品質（-0.1～1.0）" },
  run: { en: "Run", ja: "実行" },
  sampleRate: { en: "Output sample rate", ja: "出力サンプリングレート" },
  bitDepth: { en: "WAV sample format", ja: "WAV のサンプル形式" },
  bits16: { en: "16-bit integer", ja: "16 ビット整数" },
  bits24: { en: "24-bit integer", ja: "24 ビット整数" },
  bits32: { en: "32-bit float", ja: "32 ビット浮動小数点" },
  forgetScripts: { en: "Forget script files", ja: "スクリプトファイルを解除" },
  stems: { en: "Stems", ja: "ステム" },
  stemMode: { en: "Also write stems", ja: "ステムも書き出す" },
  stemNone: { en: "No stems", ja: "書き出さない" },
  stemKeys: { en: "Background / keys", ja: "BGM / 鍵盤" },
  stemPlayers: { en: "Background / 1P / 2P", ja: "BGM / 1P / 2P" },
  stemLanes: { en: "One per key lane", ja: "レーンごと" },
  stemFileNames: { en: "By sound file name", ja: "音声ファイル名ごと" },
  stemSounds: { en: "By how the sounds sound (a guess)", ja: "音の特徴ごと（推定）" },
  stemSoundGroups: { en: "Groups", ja: "グループ数" },
  stemHelp: {
    en: "A BMS says where each sound is played, not what instrument it is. Background, players and lanes split the chart exactly. File names only help when the sound files have names. Sounds groups by length and brightness, which is a guess. Stems go into a \"<name>_stems\" folder next to the output and add up to the mix.",
    ja: "BMS には音をどこで鳴らすかは書かれていますが、楽器の種類は書かれていません。BGM・プレイヤー・レーンは譜面どおりに正確に分けます。ファイル名は音声ファイルに名前がある場合だけ役立ちます。音の特徴は長さや明るさで分ける推定です。ステムは出力の隣の「<名前>_stems」フォルダに書き出され、足すとミックスになります。",
  },
  stemsWritten: { en: "%d stems written to %s", ja: "%d 個のステムを %s に書き込みました" },
  stemsKept: { en: "%d stems kept in the browser for download", ja: "%d 個のステムをダウンロード用にブラウザに保持しました" },
  stemProgress: { en: "Stem %d / %d: %s", ja: "ステム %d / %d: %s" },
  scriptsLoaded: { en: "Script files in use: %s", ja: "使用中のスクリプト: %s" },
} as const satisfies Record<string, Record<Language, string>>;

export type AppStringKey = keyof typeof APP_STRINGS;

/** An app string, printf-style. */
export function A(key: AppStringKey, ...args: unknown[]): string {
  const text = APP_STRINGS[key][language()];
  return args.length === 0 ? text : sprintf(text, ...args);
}
