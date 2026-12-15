import {ref} from "vue";
import {readAuthSession} from "@/auth/session.js";

const favorites = ref([]);
const bookmarks = ref([]);
const progress = ref({});
const defaultReaderSettings = {mode: "text", fontSize: 20, lineHeight: 1.65, letterSpacing: 0, fontFamily: "serif", pageWidth: "normal", pdfZoom: 1, theme: "paper", textColor: "#30291f", backgroundColor: "#f4ead6"};
const readerSettings = ref({...defaultReaderSettings});
let accountKey = null;

function storageKey(kind) { return `mecorion.book.${kind}.${accountKey}`; }
function read(kind, fallback) {
  try { return JSON.parse(localStorage.getItem(storageKey(kind)) || "null") ?? fallback; }
  catch { return fallback; }
}
function save(kind, value) {
  if (!accountKey) return;
  try { localStorage.setItem(storageKey(kind), JSON.stringify(value)); } catch { /* Недоступное хранилище не мешает чтению. */ }
}
export function useBookLibrary() {
  function hydrate() {
    const key = readAuthSession()?.user?.id || "guest";
    if (accountKey === key) return;
    accountKey = key;
    favorites.value = Array.isArray(read("favorites", [])) ? read("favorites", []) : [];
    bookmarks.value = Array.isArray(read("bookmarks", [])) ? read("bookmarks", []) : [];
    const savedProgress = read("progress", {});
    progress.value = savedProgress && typeof savedProgress === "object" && !Array.isArray(savedProgress) ? savedProgress : {};
    const savedSettings = read("readerSettings", {});
    readerSettings.value = savedSettings && typeof savedSettings === "object" && !Array.isArray(savedSettings) ? {...defaultReaderSettings, ...savedSettings} : {...defaultReaderSettings};
  }
  function isFavorite(id) { return favorites.value.includes(id); }
  function toggleFavorite(id) {
    favorites.value = isFavorite(id) ? favorites.value.filter(value => value !== id) : [...favorites.value, id];
    save("favorites", favorites.value);
  }
  function addBookmark(bookId, page, screen = 0, mode = "original") {
    if (bookmarks.value.some(item => item.bookId === bookId && item.page === page && (item.screen || 0) === screen && (item.mode || "original") === mode)) return;
    bookmarks.value = [{bookId, page, screen, mode, createdAt: new Date().toISOString()}, ...bookmarks.value];
    save("bookmarks", bookmarks.value);
  }
  function removeBookmark(bookId, page, screen, mode) {
    bookmarks.value = bookmarks.value.filter(item => item.bookId !== bookId || item.page !== page || (screen !== undefined && (item.screen || 0) !== screen) || (mode !== undefined && (item.mode || "original") !== mode));
    save("bookmarks", bookmarks.value);
  }
  function setProgress(bookId, page, pageCount, screen = 0, mode = "original") {
    progress.value = {...progress.value, [bookId]: {page, pageCount, screen, mode, updatedAt: new Date().toISOString()}};
    save("progress", progress.value);
  }
  function updateReaderSettings(patch) {
    readerSettings.value = {...readerSettings.value, ...patch};
    save("readerSettings", readerSettings.value);
  }
  return {favorites, bookmarks, progress, readerSettings, hydrate, isFavorite, toggleFavorite, addBookmark, removeBookmark, setProgress, updateReaderSettings};
}
