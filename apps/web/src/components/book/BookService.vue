<script setup>
import {computed, onMounted, ref, watch} from "vue";
import {useRoute, useRouter} from "#imports";
import {useBookLibrary} from "@/book/libraryState.js";
import SvgIcon from "@/components/SvgIcon.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiCard from "@/components/ui/UiCard.vue";
import UiEmptyState from "@/components/ui/UiEmptyState.vue";
import {useBookNavigation} from "@/book/navigation.js";

const route = useRoute();
const router = useRouter();
const catalog = ref([]);
const personal = useBookLibrary();
const favoriteIds = personal.favorites;
const searchQuery = ref(String(route.query.q || ""));
const loading = ref(true);
const catalogError = ref("");
const activeSection = computed(() => {
  if (route.path.startsWith("/books/read/")) return "library";
  const section = route.path.split("/")[2] || "home";
  return ["home", "library", "favorites", "bookmarks", "reading"].includes(section) ? section : "home";
});
const favorites = computed(() => catalog.value.filter(book => favoriteIds.value.includes(book.id)));
const reading = computed(() => catalog.value.filter(book => personal.progress.value[book.id]));
const savedBookmarks = computed(() => personal.bookmarks.value.filter(item => catalog.value.some(book => book.id === item.bookId)));
const results = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase();
  return query ? catalog.value.filter(book => (book.title + " " + book.author + " " + book.subtitle).toLocaleLowerCase().includes(query)) : catalog.value;
});
const visibleBooks = computed(() => activeSection.value === "favorites" ? favorites.value : activeSection.value === "reading" ? reading.value : results.value);
const topics = computed(() => [
  {name: "Новинки", detail: "Недавно добавлены", count: catalog.value.length, tone: "rose", query: ""},
  {name: "Литература", detail: "Рассказы и романы", count: catalog.value.filter(book => /роман|повест|рассказ/i.test(book.title + " " + book.subtitle)).length, tone: "violet", query: "роман"},
  {name: "Программирование", detail: "Для разработчиков", count: catalog.value.filter(book => /программ|разработ|код/i.test(book.title + " " + book.subtitle)).length, tone: "green", query: "программ"},
]);
function show(section, query = {}) { router.push({path: section === "home" ? "/books" : "/books/" + section, query}); }
function isFavorite(id) { return personal.isFavorite(id); }
function toggleFavorite(id) { personal.toggleFavorite(id); }
function progressLink(id) {
  const at = personal.progress.value[id];
  return {path: `/books/read/${id}`, query: {page: at?.page || 1, screen: at?.screen || undefined, mode: at?.mode === "original" ? "original" : undefined}};
}
function bookmarkLink(item) {
  return {path: `/books/read/${item.bookId}`, query: {page: item.page, screen: item.screen || undefined, mode: item.mode || "original"}};
}
function countLabel(count, one, few, many) {
  const word = count % 10 === 1 && count % 100 !== 11 ? one : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? few : many;
  return `${count} ${word}`;
}
function topicSearch(topic) { searchQuery.value = topic.query; show("library", topic.query ? {q: topic.query} : {}); }
onMounted(async () => {
  personal.hydrate();
  try {
    const response = await fetch("/api/v1/books?limit=200", {credentials: "include"});
    if (!response.ok) throw new Error("Каталог книг временно недоступен");
    const payload = await response.json();
    catalog.value = (payload.items || []).map(item => ({
      ...item,
      author: (item.authors || []).map(author => author.name).join(", "),
      subtitle: item.description || "",
      coverTone: "amber",
    }));
  } catch (caught) { catalogError.value = caught.message || "Не удалось загрузить каталог книг"; }
  finally { loading.value = false; }
});
watch(() => route.query.q, value => { searchQuery.value = typeof value === "string" ? value : ""; });
useBookNavigation(activeSection);
</script>

<template>
  <main class="mebook-app mebook-catalog-app"><div class="mebook-catalog-content">
    <template v-if="activeSection === 'home'">
      <section class="mebook-catalog-hero" aria-labelledby="mebook-hero-title">
        <div class="mebook-catalog-hero__copy">
          <p class="mebook-catalog-kicker">Mecorion Book · Ваша библиотека</p>
          <h1 id="mebook-hero-title">Истории, к которым хочется возвращаться</h1>
          <p>Книги из каталога Mecorion — выбирайте и сохраняйте любимые. Откройте книгу и читайте PDF прямо в Mecorion.</p>
          <div class="mebook-catalog-hero__actions"><UiButton @click="show('library')"><SvgIcon name="searchGlass" /> Найти книгу</UiButton></div>
        </div>
        <div class="mebook-hero__topics" aria-label="Подборки"><p>Откройте новое</p>
          <UiButton v-for="topic in topics" :key="topic.name" unstyled class="mebook-topic" :class="`mebook-topic--${topic.tone}`" @click="topicSearch(topic)"><span><strong>{{ topic.name }}</strong><small>{{ topic.detail }}</small></span><b>+{{ topic.count }}</b></UiButton>
        </div>
      </section>
      <section class="mebook-catalog-section" aria-labelledby="mebook-discover-title">
        <div class="mebook-section__heading"><div><p class="mebook-catalog-kicker">Каталог</p><h2 id="mebook-discover-title">На книжной полке</h2></div><UiButton variant="ghost" @click="show('library')">Все книги <SvgIcon name="arrow-up-right-1" /></UiButton></div>
        <p v-if="catalogError" role="alert">{{ catalogError }}</p>
        <p v-else-if="loading" role="status">Загружаем книги…</p>
        <div v-else-if="catalog.length" class="mebook-book-strip">
          <UiCard v-for="book in catalog" :key="book.id" raw unstyled class="mebook-book" :class="`mebook-book--${book.coverTone}`">
            <UiButton unstyled class="mebook-book__cover" :to="`/books/book/${book.id}`" :aria-label="`Открыть книгу ${book.title}`"><img v-if="book.coverAssetId" :src="`/api/v1/books/${book.id}/cover`" alt="" /><template v-else><span>{{ book.author }}</span><strong>{{ book.title }}</strong><small>Mecorion Book</small></template></UiButton>
            <div class="mebook-book__meta"><div><h3><UiButton unstyled :to="`/books/book/${book.id}`">{{ book.title }}</UiButton></h3><p>{{ book.author }}</p></div><UiButton icon variant="ghost" :aria-label="isFavorite(book.id) ? `Убрать ${book.title} из избранного` : `Добавить ${book.title} в избранное`" :aria-pressed="isFavorite(book.id)" @click="toggleFavorite(book.id)"><SvgIcon name="heart" /></UiButton></div>
            <span class="mebook-catalog-kicker">{{ book.fileMime === 'application/pdf' ? 'PDF' : book.fileMime === 'application/epub+zip' ? 'EPUB' : 'TXT' }}</span>
          </UiCard>
        </div>
        <UiEmptyState v-else title="Книг пока нет" description="Загрузите первую книгу через Mecorion Admin — она появится здесь после публикации." />
      </section>
      <section class="mebook-catalog-section" aria-labelledby="mebook-my-title">
        <div class="mebook-section__heading"><div><p class="mebook-catalog-kicker">Личное пространство</p><h2 id="mebook-my-title">Мои книги</h2></div></div>
        <div class="mebook-collections">
          <UiCard raw unstyled class="mebook-collection"><div class="mebook-collection__icon"><SvgIcon name="heart" /></div><span>{{ countLabel(favorites.length, 'книга', 'книги', 'книг') }}</span><h3>Избранное</h3><p>Все истории, которым вы поставили сердечко.</p><UiButton variant="ghost" @click="show('favorites')">Открыть подборку <SvgIcon name="arrow-up-right-1" /></UiButton></UiCard>
          <UiCard raw unstyled class="mebook-collection"><div class="mebook-collection__icon"><SvgIcon name="book" /></div><span>{{ countLabel(reading.length, 'книга', 'книги', 'книг') }}</span><h3>Читаю сейчас</h3><p>Книги, которые вы открывали в читалке.</p><UiButton variant="ghost" @click="show('reading')">Открыть раздел <SvgIcon name="arrow-up-right-1" /></UiButton></UiCard>
          <UiCard raw unstyled class="mebook-collection"><div class="mebook-collection__icon"><SvgIcon name="book" /></div><span>{{ countLabel(savedBookmarks.length, 'место', 'места', 'мест') }}</span><h3>Закладки</h3><p>Возвращайтесь к сохранённым страницам.</p><UiButton variant="ghost" @click="show('bookmarks')">К закладкам <SvgIcon name="arrow-up-right-1" /></UiButton></UiCard>
        </div>
      </section>
    </template>
    <template v-else-if="activeSection === 'library' || activeSection === 'favorites' || activeSection === 'reading'">
      <header class="mebook-catalog-page-heading"><p class="mebook-catalog-kicker">Mecorion Book</p><h1>{{ activeSection === 'library' ? 'Библиотека' : activeSection === 'favorites' ? 'Избранное' : 'Читаю сейчас' }}</h1><p>{{ activeSection === 'library' ? 'Найдите книгу по названию или автору.' : activeSection === 'favorites' ? 'Книги, которым вы поставили сердечко.' : 'Книги, которые вы начали читать и к которым вернулись.' }}</p></header>
      <p v-if="catalogError" role="alert">{{ catalogError }}</p>
      <p v-else-if="loading" role="status">Загружаем книги…</p>
      <div v-else-if="visibleBooks.length" class="mebook-list">
        <UiCard v-for="book in visibleBooks" :key="book.id" raw unstyled class="mebook-list-card">
          <UiButton unstyled class="mebook-list-card__cover" :class="`mebook-book--${book.coverTone}`" :to="`/books/book/${book.id}`" :aria-label="`Открыть книгу ${book.title}`"><img v-if="book.coverAssetId" :src="`/api/v1/books/${book.id}/cover`" alt="" /><strong v-else>{{ book.title }}</strong></UiButton>
          <div class="mebook-list-card__body"><span class="mebook-catalog-kicker">{{ book.fileMime === 'application/pdf' ? 'PDF' : book.fileMime === 'application/epub+zip' ? 'EPUB' : 'TXT' }}</span><h2><UiButton unstyled :to="`/books/book/${book.id}`">{{ book.title }}</UiButton></h2><p>{{ book.author }} · {{ book.subtitle }}</p><div class="mebook-list-card__actions"><UiButton :to="`/books/book/${book.id}`">О книге</UiButton><UiButton v-if="book.fileMime === 'application/pdf'" variant="secondary" :to="progressLink(book.id)">{{ personal.progress.value[book.id] ? 'Продолжить' : 'Читать' }}</UiButton><UiButton icon variant="ghost" :aria-label="isFavorite(book.id) ? 'Убрать из избранного' : 'Добавить в избранное'" :aria-pressed="isFavorite(book.id)" @click="toggleFavorite(book.id)"><SvgIcon name="heart" /></UiButton></div></div>
        </UiCard>
      </div>
      <UiEmptyState v-else :title="activeSection === 'favorites' ? 'Пока нет любимых книг' : activeSection === 'reading' ? 'Вы пока не открывали книги' : 'Книги не найдены'" :description="activeSection === 'favorites' ? 'Нажмите на сердечко у книги в каталоге.' : activeSection === 'reading' ? 'Откройте PDF и начните читать.' : 'Попробуйте другое название или дождитесь первой книги.'"><template #actions><UiButton @click="show('library')">Перейти в библиотеку</UiButton></template></UiEmptyState>
    </template>
    <template v-else-if="activeSection === 'bookmarks'">
      <header class="mebook-catalog-page-heading"><p class="mebook-catalog-kicker">Моя библиотека</p><h1>Закладки</h1><p>Здесь хранятся страницы, которые вы отметили в читалке.</p></header>
      <p v-if="catalogError" role="alert">{{ catalogError }}</p>
      <p v-else-if="loading" role="status">Загружаем книги…</p>
      <div v-else-if="savedBookmarks.length" class="mebook-bookmarks"><UiCard v-for="item in savedBookmarks" :key="`${item.bookId}-${item.page}-${item.screen || 0}-${item.mode || 'original'}`" raw unstyled class="mebook-bookmark"><div><h2>{{ catalog.find(book => book.id === item.bookId)?.title }}</h2><p>Страница PDF {{ item.page }}{{ item.mode === 'text' ? ` · экран ${(item.screen || 0) + 1}` : '' }}</p></div><div class="mebook-bookmark__actions"><UiButton :to="bookmarkLink(item)">Читать с закладки</UiButton><UiButton variant="ghost" @click="personal.removeBookmark(item.bookId, item.page, item.screen || 0, item.mode || 'original')">Удалить</UiButton></div></UiCard></div><UiEmptyState v-else title="Закладок пока нет" description="Откройте PDF и отметьте нужную страницу."><template #actions><UiButton @click="show('library')">К библиотеке</UiButton></template></UiEmptyState>
    </template>
  </div></main>
</template>
