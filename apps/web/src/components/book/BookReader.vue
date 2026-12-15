<script setup>
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from "vue";
import {useRoute, useRouter} from "#imports";
import SvgIcon from "@/components/SvgIcon.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiDrawer from "@/components/ui/UiDrawer.vue";
import UiEmptyState from "@/components/ui/UiEmptyState.vue";
import UiInput from "@/components/ui/UiInput.vue";
import UiSelect from "@/components/ui/UiSelect.vue";
import UiSlider from "@/components/ui/UiSlider.vue";
import {useBookLibrary} from "@/book/libraryState.js";

const route = useRoute();
const router = useRouter();
const id = String(route.params.id);
const library = useBookLibrary();
const book = ref(null);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const pageNumber = ref(1);
const pageCount = ref(0);
const pageInput = ref("1");
const screenIndex = ref(0);
const screenCount = ref(1);
const paragraphs = ref([]);
const textFrame = ref(null);
const textColumns = ref(null);
const pdfFrame = ref(null);
const canvas = ref(null);
const readerApp = ref(null);
const controlsVisible = ref(false);
const drawerOpen = ref(false);
const drawerSection = ref("settings");
const settings = computed(() => library.readerSettings.value);
const mode = computed(() => settings.value.mode);
const themes = {
  paper: {backgroundColor: "#f4ead6", textColor: "#30291f"},
  light: {backgroundColor: "#ffffff", textColor: "#202229"},
  dark: {backgroundColor: "#1b1c24", textColor: "#ece9e2"},
  night: {backgroundColor: "#10151a", textColor: "#c4d6d7"},
};
const fontOptions = [{value: "serif", label: "Книжный"}, {value: "sans", label: "Современный"}, {value: "mono", label: "Моноширинный"}];
const widthOptions = [{value: "narrow", label: "Узкая строка"}, {value: "normal", label: "Обычная"}, {value: "wide", label: "Широкая строка"}];
const readerStyle = computed(() => ({
  "--reader-background": settings.value.backgroundColor,
  "--reader-text": settings.value.textColor,
  "--reader-font-size": `${settings.value.fontSize}px`,
  "--reader-line-height": settings.value.lineHeight,
  "--reader-letter-spacing": `${settings.value.letterSpacing}px`,
  "--reader-font-family": settings.value.fontFamily === "sans" ? "Rubik, sans-serif" : settings.value.fontFamily === "mono" ? "ui-monospace, monospace" : "Georgia, serif",
  "--reader-max-width": settings.value.pageWidth === "narrow" ? "620px" : settings.value.pageWidth === "wide" ? "1080px" : "820px",
}));
const bookmarks = computed(() => library.bookmarks.value.filter(item => item.bookId === id).sort((a, b) => a.page - b.page || (a.screen || 0) - (b.screen || 0)));
const bookmarkScreen = computed(() => screenIndex.value);
const isBookmarked = computed(() => bookmarks.value.some(item => item.page === pageNumber.value && (item.screen || 0) === bookmarkScreen.value && (item.mode || "original") === mode.value));
const isLast = computed(() => pageNumber.value === pageCount.value && screenIndex.value === screenCount.value - 1);
const textCache = new Map();
let documentTask, pdfDocument, renderTask, resizeObserver, resizeTimer, controlsTimer, noticeTimer;
let requestVersion = 0, touchX = 0, touchY = 0, lastTouchAt = 0;

function revealControls() {
  controlsVisible.value = true;
  clearTimeout(controlsTimer);
  if (!drawerOpen.value) controlsTimer = setTimeout(() => { controlsVisible.value = false; }, 3000);
}
function showNotice(message) {
  notice.value = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.value = ""; }, 4200);
}

function goBack() {
  const previous = window.history.state?.back;
  if (typeof previous === "string" && previous.startsWith("/books")) router.back();
  else router.push(`/books/book/${id}`);
}
function updateSetting(key, value) { library.updateReaderSettings({[key]: value}); }
function chooseTheme(theme) { library.updateReaderSettings({theme, ...themes[theme]}); }
function chooseColor(key, value) { library.updateReaderSettings({theme: "custom", [key]: value}); }
async function resetSettings() { library.updateReaderSettings({mode: "text", fontSize: 20, lineHeight: 1.65, letterSpacing: 0, fontFamily: "serif", pageWidth: "normal", pdfZoom: 1, theme: "paper", ...themes.paper}); await showPage(); saveLocation(); }
function openDrawer(section) { drawerSection.value = section; drawerOpen.value = true; clearTimeout(controlsTimer); controlsVisible.value = true; }
function extractParagraphs(content) {
  const lines = []; let line = "";
  for (const item of content.items) {
    if (typeof item.str !== "string") continue;
    const fragment = item.str.trim();
    if (fragment) line += (line && !line.endsWith("-") ? " " : "") + fragment;
    if (item.hasEOL) { if (line.trim()) lines.push(line.trim()); line = ""; }
  }
  if (line.trim()) lines.push(line.trim());
  const result = []; let paragraph = "";
  for (const item of lines) {
    if (paragraph && paragraph.length + item.length > 500) { result.push(paragraph); paragraph = ""; }
    paragraph += (paragraph ? " " : "") + item;
  }
  if (paragraph) result.push(paragraph);
  return result;
}
async function getText(page) {
  if (textCache.has(page)) return textCache.get(page);
  const pdfPage = await pdfDocument.getPage(page);
  const result = extractParagraphs(await pdfPage.getTextContent());
  textCache.set(page, result);
  return result;
}
function reflow(requested = screenIndex.value) {
  if (mode.value !== "text" || !textFrame.value || !textColumns.value) return;
  const width = textFrame.value.clientWidth;
  if (!width) return;
  textColumns.value.style.columnWidth = `${width}px`;
  const gap = 28;
  screenCount.value = Math.max(1, Math.round((textColumns.value.scrollWidth + gap) / (width + gap)));
  screenIndex.value = Math.min(Math.max(0, requested), screenCount.value - 1);
  textFrame.value.scrollLeft = screenIndex.value * (width + gap);
}
function positionPdf(requested = screenIndex.value) {
  if (!pdfFrame.value || !canvas.value) return;
  const frameWidth = pdfFrame.value.clientWidth;
  const frameHeight = pdfFrame.value.clientHeight;
  const canvasWidth = parseFloat(canvas.value.style.width) || 0;
  const canvasHeight = parseFloat(canvas.value.style.height) || 0;
  if (!frameWidth || !frameHeight || !canvasWidth || !canvasHeight) return;
  const columns = Math.max(1, Math.ceil(canvasWidth / frameWidth));
  const rows = Math.max(1, Math.ceil(canvasHeight / frameHeight));
  screenCount.value = columns * rows;
  screenIndex.value = Math.min(Math.max(0, requested), screenCount.value - 1);
  const column = screenIndex.value % columns;
  const row = Math.floor(screenIndex.value / columns);
  const left = columns === 1 ? (frameWidth - canvasWidth) / 2 : -Math.min(column * frameWidth, canvasWidth - frameWidth);
  const top = -Math.min(row * frameHeight, Math.max(0, canvasHeight - frameHeight));
  canvas.value.style.left = `${left}px`;
  canvas.value.style.top = `${top}px`;
}
async function renderPdf(requested = screenIndex.value, lastScreen = false) {
  if (!pdfDocument || !canvas.value || !pdfFrame.value) return;
  const version = ++requestVersion;
  renderTask?.cancel(); renderTask = null;
  busy.value = true;
  try {
    const page = await pdfDocument.getPage(pageNumber.value);
    if (version !== requestVersion) return;
    const natural = page.getViewport({scale: 1});
    const zoom = Number(settings.value.pdfZoom) || 1;
    const scale = Math.max(.1, Math.min(4, pdfFrame.value.clientWidth / natural.width * zoom));
    const viewport = page.getViewport({scale});
    const ratio = Math.max(.5, Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(24000000 / (viewport.width * viewport.height))));
    canvas.value.width = Math.round(viewport.width * ratio);
    canvas.value.height = Math.round(viewport.height * ratio);
    canvas.value.style.width = `${Math.round(viewport.width)}px`;
    canvas.value.style.height = `${Math.round(viewport.height)}px`;
    positionPdf(lastScreen ? Number.MAX_SAFE_INTEGER : requested);
    renderTask = page.render({canvas: canvas.value, canvasContext: canvas.value.getContext("2d", {alpha: false}), viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0]});
    await renderTask.promise;
  } catch (caught) {
    if (caught?.name !== "RenderingCancelledException") showNotice("Не удалось отобразить страницу PDF");
  } finally { if (version === requestVersion) busy.value = false; }
}
async function showPage(requestedScreen = 0, lastScreen = false) {
  pageInput.value = String(pageNumber.value);
  if (mode.value === "original") { await nextTick(); await renderPdf(requestedScreen, lastScreen); return; }
  const version = ++requestVersion;
  busy.value = true;
  try {
    const blocks = await getText(pageNumber.value);
    if (version !== requestVersion) return;
    if (!blocks.length) throw new Error("NO_TEXT");
    paragraphs.value = blocks;
    await nextTick();
    await new Promise(resolve => requestAnimationFrame(resolve));
    reflow(lastScreen ? Number.MAX_SAFE_INTEGER : requestedScreen);
  } catch {
    showNotice("На этой странице нет извлекаемого текста. Показываем оригинал PDF.");
    updateSetting("mode", "original");
    await nextTick();
    await renderPdf(requestedScreen, lastScreen);
  } finally { if (version === requestVersion) busy.value = false; }
}
function saveLocation() {
  const screen = screenIndex.value;
  library.setProgress(id, pageNumber.value, pageCount.value, screen, mode.value);
  router.replace({query: {page: pageNumber.value > 1 ? String(pageNumber.value) : undefined, screen: screen ? String(screen) : undefined, mode: mode.value === "original" ? "original" : undefined}});
}
async function goToPage(value, screen = 0) {
  const target = Number(value);
  if (!Number.isInteger(target) || target < 1 || target > pageCount.value) { pageInput.value = String(pageNumber.value); return; }
  pageNumber.value = target;
  await showPage(screen);
  saveLocation();
}
async function turn(direction) {
  if (busy.value) return;
  if (direction > 0 && screenIndex.value < screenCount.value - 1) { if (mode.value === "text") reflow(screenIndex.value + 1); else positionPdf(screenIndex.value + 1); saveLocation(); return; }
  if (direction < 0 && screenIndex.value > 0) { if (mode.value === "text") reflow(screenIndex.value - 1); else positionPdf(screenIndex.value - 1); saveLocation(); return; }
  const target = pageNumber.value + direction;
  if (target < 1 || target > pageCount.value) return;
  pageNumber.value = target;
  await showPage(0, direction < 0);
  saveLocation();
}
async function setMode(nextMode) {
  if (mode.value === nextMode) return;
  notice.value = "";
  updateSetting("mode", nextMode);
  await showPage();
  saveLocation();
}
function toggleBookmark() {
  if (isBookmarked.value) library.removeBookmark(id, pageNumber.value, bookmarkScreen.value, mode.value);
  else library.addBookmark(id, pageNumber.value, bookmarkScreen.value, mode.value);
}
async function openBookmark(item) {
  drawerOpen.value = false;
  if (mode.value !== (item.mode || "original")) updateSetting("mode", item.mode || "original");
  await goToPage(item.page, item.screen || 0);
}
function onKeydown(event) {
  if (drawerOpen.value || event.altKey || event.metaKey || event.ctrlKey || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName)) return;
  if (["ArrowRight", "PageDown"].includes(event.key)) { event.preventDefault(); turn(1); }
  if (["ArrowLeft", "PageUp"].includes(event.key)) { event.preventDefault(); turn(-1); }
  if (event.key === "Escape") { controlsVisible.value = !controlsVisible.value; if (controlsVisible.value) revealControls(); }
}
function onTouchStart(event) { touchX = event.changedTouches[0]?.clientX || 0; touchY = event.changedTouches[0]?.clientY || 0; }
function onTouchEnd(event) {
  const point = event.changedTouches[0];
  const x = (point?.clientX || 0) - touchX;
  const y = (point?.clientY || 0) - touchY;
  lastTouchAt = Date.now();
  if (Math.abs(x) > 55 && Math.abs(x) > Math.abs(y) * 1.3) turn(x < 0 ? 1 : -1);
  else if (Math.abs(x) < 15 && Math.abs(y) < 15 && point) handleStageTap(point.clientX);
}
function handleStageTap(clientX) {
  if (window.getSelection()?.toString()) return;
  const width = readerApp.value?.clientWidth || window.innerWidth;
  if (clientX < width * .2) turn(-1);
  else if (clientX > width * .8) turn(1);
  else revealControls();
}
function onStageClick(event) { if (Date.now() - lastTouchAt > 500) handleStageTap(event.clientX); }
onMounted(async () => {
  library.hydrate();
  window.addEventListener("keydown", onKeydown);
  try {
    const response = await fetch(`/api/v1/books/${id}`, {credentials: "include"});
    if (!response.ok) throw new Error(response.status === 404 ? "Книга не найдена или ещё не опубликована" : "Не удалось загрузить книгу");
    book.value = await response.json();
    if (book.value.fileMime !== "application/pdf") throw new Error("Настраиваемое чтение пока доступно для PDF. Этот файл можно скачать со страницы книги.");
    const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    documentTask = pdfjs.getDocument({url: `/api/v1/books/${id}/file`, withCredentials: true});
    pdfDocument = await documentTask.promise;
    pageCount.value = pdfDocument.numPages;
    const saved = library.progress.value[id];
    const requested = Number(route.query.page || saved?.page || 1);
    pageNumber.value = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), pageCount.value) : 1;
    const requestedScreen = Number(route.query.screen || saved?.screen || 0);
    const preferredMode = route.query.mode || saved?.mode;
    if (preferredMode === "original" || preferredMode === "text") updateSetting("mode", preferredMode);
    loading.value = false;
    await nextTick();
    await showPage(Number.isInteger(requestedScreen) ? requestedScreen : 0);
    saveLocation();
    resizeObserver = new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (mode.value === "text") reflow(); else renderPdf(screenIndex.value); }, 120); });
    if (textFrame.value) resizeObserver.observe(textFrame.value);
    if (pdfFrame.value) resizeObserver.observe(pdfFrame.value);
  } catch (caught) { error.value = caught.message || "Не удалось открыть книгу"; loading.value = false; }
});
watch(() => [settings.value.fontSize, settings.value.lineHeight, settings.value.letterSpacing, settings.value.fontFamily, settings.value.pageWidth], async () => {
  await nextTick();
  if (mode.value === "text") reflow();
});
watch(() => settings.value.pdfZoom, () => { if (mode.value === "original") renderPdf(screenIndex.value); });
watch(drawerOpen, open => { if (!open) revealControls(); });
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  resizeObserver?.disconnect(); clearTimeout(resizeTimer); clearTimeout(controlsTimer); clearTimeout(noticeTimer); requestVersion++;
  renderTask?.cancel(); documentTask?.destroy();
});
</script>

<template>
  <main ref="readerApp" class="mebook-reader-app" :class="{'mebook-reader-app--controls': controlsVisible || drawerOpen}" :style="readerStyle" @pointermove.passive="revealControls">
    <header class="mebook-reader-topbar">
      <UiButton variant="ghost" size="sm" @click="goBack"><SvgIcon name="chevron-right" class="mebook-chevron--back" /> К книге</UiButton>
      <div class="mebook-reader-topbar__title"><strong>{{ book?.title || 'Читалка Mecorion' }}</strong><small v-if="book">{{ book.authors?.map(item => item.name).join(', ') }}</small></div>
      <div class="mebook-reader-topbar__actions"><UiButton v-if="book" variant="ghost" size="sm" :aria-pressed="isBookmarked" @click="toggleBookmark"><SvgIcon name="book" /> {{ isBookmarked ? 'Закладка сохранена' : 'Закладка' }}</UiButton><UiButton variant="ghost" size="sm" @click="openDrawer('settings')"><SvgIcon name="settings" /> Настройки</UiButton></div>
    </header>
    <p v-if="loading" class="mebook-reader-message" role="status">Открываем книгу…</p>
    <UiEmptyState v-else-if="error" title="Не удалось открыть книгу" :description="error"><template #actions><UiButton :to="`/books/book/${id}`">К странице книги</UiButton></template></UiEmptyState>
    <template v-else>
      <div class="mebook-reader-tools"><div class="mebook-reader-tools__modes"><UiButton :variant="mode === 'text' ? 'secondary' : 'ghost'" size="sm" :aria-pressed="mode === 'text'" @click="setMode('text')">Гибкий текст</UiButton><UiButton :variant="mode === 'original' ? 'secondary' : 'ghost'" size="sm" :aria-pressed="mode === 'original'" @click="setMode('original')">Оригинал PDF</UiButton></div><UiButton variant="ghost" size="sm" @click="openDrawer('bookmarks')">Мои закладки · {{ bookmarks.length }}</UiButton></div>
      <p v-if="notice" class="mebook-reader-notice" role="status">{{ notice }}</p>
      <section class="mebook-reader-stage" :aria-label="`Страница ${pageNumber} книги ${book.title}`" @click="onStageClick" @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd">
        <div v-show="mode === 'text'" ref="textFrame" class="mebook-reader-sheet mebook-reader-sheet--text"><div ref="textColumns" class="mebook-reader-columns"><p v-for="(paragraph, index) in paragraphs" :key="index">{{ paragraph }}</p></div></div>
        <div v-show="mode === 'original'" ref="pdfFrame" class="mebook-reader-sheet mebook-reader-sheet--pdf"><canvas ref="canvas" :aria-label="`Страница ${pageNumber} книги ${book.title}`" role="img" /></div>
        <span v-if="busy" class="mebook-reader-stage__loading" role="status">Загружаем страницу…</span>
      </section>
      <footer class="mebook-reader-footer"><UiButton variant="secondary" :disabled="pageNumber <= 1 && screenIndex <= 0" @click="turn(-1)"><SvgIcon name="chevron-right" class="mebook-chevron--back" /> Назад</UiButton><div class="mebook-reader-footer__position"><strong>{{ mode === 'text' ? `Экран ${screenIndex + 1} из ${screenCount}` : `Часть ${screenIndex + 1} из ${screenCount}` }}</strong><span>Страница PDF {{ pageNumber }} из {{ pageCount }}</span></div><UiButton :disabled="isLast" @click="turn(1)">Далее <SvgIcon name="chevron-right" /></UiButton></footer>
    </template>
    <UiDrawer v-model="drawerOpen" side="right" size="min(420px, 100vw)" :title="drawerSection === 'settings' ? 'Настройки чтения' : 'Закладки'" :description="drawerSection === 'settings' ? 'Подстройте книгу под себя. Настройки сохраняются автоматически.' : 'Вернитесь к сохранённому месту.'">
      <div v-if="drawerSection === 'settings'" class="mebook-reader-settings">
        <div v-if="mode === 'original'" class="mebook-reader-setting"><div><strong>Масштаб PDF</strong><span>{{ Math.round((settings.pdfZoom || 1) * 100) }}%</span></div><UiSlider :model-value="settings.pdfZoom || 1" label="Масштаб PDF" :min="0.75" :max="2" :step="0.05" @update:model-value="updateSetting('pdfZoom', $event)" /></div>
        <template v-if="mode === 'text'">
        <div class="mebook-reader-setting"><div><strong>Размер шрифта</strong><span>{{ settings.fontSize }} px</span></div><UiSlider :model-value="settings.fontSize" label="Размер шрифта" :min="14" :max="34" :step="1" @update:model-value="updateSetting('fontSize', $event)" /></div>
        <div class="mebook-reader-setting"><div><strong>Межстрочный интервал</strong><span>{{ settings.lineHeight }}</span></div><UiSlider :model-value="settings.lineHeight" label="Межстрочный интервал" :min="1.2" :max="2.4" :step="0.05" @update:model-value="updateSetting('lineHeight', $event)" /></div>
        <div class="mebook-reader-setting"><div><strong>Межбуквенный интервал</strong><span>{{ settings.letterSpacing }} px</span></div><UiSlider :model-value="settings.letterSpacing" label="Межбуквенный интервал" :min="-0.5" :max="3" :step="0.1" @update:model-value="updateSetting('letterSpacing', $event)" /></div>
        <UiSelect :model-value="settings.fontFamily" label="Шрифт" :options="fontOptions" @update:model-value="updateSetting('fontFamily', $event)" />
        <UiSelect :model-value="settings.pageWidth" label="Ширина страницы" :options="widthOptions" @update:model-value="updateSetting('pageWidth', $event)" />
        <div class="mebook-reader-setting"><strong>Оформление</strong><div class="mebook-reader-themes"><UiButton v-for="(colors, theme) in themes" :key="theme" unstyled class="mebook-reader-theme" :class="{'mebook-reader-theme--active': settings.theme === theme}" :style="{background: colors.backgroundColor, color: colors.textColor}" :aria-label="`Тема ${theme}`" :aria-pressed="settings.theme === theme" @click="chooseTheme(theme)">Аа</UiButton></div></div>
        <div class="mebook-reader-colors"><UiInput :model-value="settings.textColor" type="color" label="Цвет текста" @update:model-value="chooseColor('textColor', $event)" /><UiInput :model-value="settings.backgroundColor" type="color" label="Цвет фона" @update:model-value="chooseColor('backgroundColor', $event)" /></div>
        </template>
        <p v-if="mode === 'original'" class="mebook-reader-settings__hint">PDF сохраняет исходную вёрстку. Для настройки шрифта и цветов выберите «Гибкий текст».</p>
        <UiButton variant="outline" @click="resetSettings">Сбросить настройки</UiButton>
      </div>
      <div v-else class="mebook-reader-bookmarks"><p v-if="!bookmarks.length">Закладок пока нет. Нажмите «Закладка» на нужном экране.</p><UiButton v-for="item in bookmarks" :key="`${item.page}-${item.screen || 0}-${item.mode || 'original'}`" unstyled class="mebook-reader-bookmark" @click="openBookmark(item)"><span>Страница PDF {{ item.page }}<small>{{ item.mode === 'text' ? `Экран ${(item.screen || 0) + 1}` : `Часть ${(item.screen || 0) + 1}` }}</small></span><SvgIcon name="chevron-right" /></UiButton></div>
      <form v-if="book" class="mebook-reader-jump" @submit.prevent="goToPage(pageInput); drawerOpen = false"><UiInput v-model="pageInput" type="number" min="1" :max="pageCount" label="Перейти к странице PDF" /><UiButton type="submit">Перейти</UiButton></form>
    </UiDrawer>
  </main>
</template>
