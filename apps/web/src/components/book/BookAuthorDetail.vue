<script setup>
import {computed, onMounted, ref} from "vue";
import {useRoute, useRouter} from "#imports";
import SvgIcon from "@/components/SvgIcon.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiCard from "@/components/ui/UiCard.vue";
import UiEmptyState from "@/components/ui/UiEmptyState.vue";
import {useBookNavigation} from "@/book/navigation.js";

const route = useRoute();
const router = useRouter();
const id = String(route.params.id);
const author = ref(null);
const loading = ref(true);
const error = ref("");
const primaryBooks = computed(() => author.value?.books.filter(book => book.authors.some(credit => credit.id === id && credit.role === "AUTHOR")) || []);
const coauthoredBooks = computed(() => author.value?.books.filter(book => book.authors.some(credit => credit.id === id && credit.role === "CO_AUTHOR")) || []);
const kindLabel = computed(() => ({PERSON: "Автор", GROUP: "Группа авторов", ORGANIZATION: "Организация"})[author.value?.kind] || "Автор");
const initials = computed(() => author.value?.name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toLocaleUpperCase("ru-RU") || "");
const bookCountLabel = computed(() => {
  const count = author.value?.books.length || 0;
  const word = count % 10 === 1 && count % 100 !== 11 ? "книга" : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? "книги" : "книг";
  return `${count} ${word}`;
});
function goBack() {
  const previous = window.history.state?.back;
  if (typeof previous === "string" && previous.startsWith("/books")) router.back();
  else router.push("/books/authors");
}
async function loadAuthor() {
  loading.value = true; error.value = "";
  try {
    const response = await fetch(`/api/v1/books/authors/${id}`, {credentials: "include"});
    if (!response.ok) throw new Error(response.status === 404 ? "Автор не найден или его книги ещё не опубликованы" : "Не удалось загрузить страницу автора");
    author.value = await response.json();
  } catch (caught) { error.value = caught.message || "Не удалось загрузить страницу автора"; }
  finally { loading.value = false; }
}
onMounted(loadAuthor);
useBookNavigation("authors");
</script>

<template>
  <main class="mebook-app mebook-catalog-app"><div class="mebook-catalog-content">
    <UiButton variant="ghost" size="sm" class="mebook-back" @click="goBack"><SvgIcon name="chevron-right" class="mebook-chevron--back" /> Назад</UiButton>
    <p v-if="loading" role="status">Загружаем автора…</p>
    <UiEmptyState v-else-if="error" title="Страница автора недоступна" :description="error"><template #actions><UiButton to="/books/authors">Все авторы</UiButton></template></UiEmptyState>
    <template v-else>
      <header class="mebook-author-detail__hero">
        <div class="mebook-author-detail__portrait">
          <img v-if="author.hasPhoto" :src="`/api/v1/books/authors/${id}/photo`" :alt="`Фото автора ${author.name}`" />
          <span v-else aria-hidden="true">{{ initials }}</span>
        </div>
        <div class="mebook-author-detail__intro">
          <p class="mebook-catalog-kicker">Mecorion Book · {{ kindLabel }}</p>
          <h1>{{ author.name }}</h1>
          <p>{{ bookCountLabel }} в Mecorion Book</p>
          <div class="mebook-author-detail__stats"><span>{{ primaryBooks.length }} как основной автор</span><span v-if="coauthoredBooks.length">{{ coauthoredBooks.length }} в соавторстве</span></div>
          <UiButton :to="'#author-books'">Смотреть книги <SvgIcon name="arrow-up-right-1" /></UiButton>
        </div>
      </header>
      <section class="mebook-author-detail__biography" aria-labelledby="author-biography-title">
        <p class="mebook-catalog-kicker">Об авторе</p><h2 id="author-biography-title">Биография</h2>
        <p v-if="author.description">{{ author.description }}</p>
        <p v-else>Биография автора пока не добавлена.</p>
      </section>
      <section id="author-books" class="mebook-author-detail__books" aria-labelledby="author-books-title">
        <div class="mebook-author-detail__section-heading"><div><p class="mebook-catalog-kicker">Библиография на Mecorion</p><h2 id="author-books-title">Книги автора</h2></div><span>{{ author.books.length }} опубликовано</span></div>
        <div class="mebook-author-detail__book-grid">
          <UiCard v-for="book in author.books" :key="book.id" raw unstyled class="mebook-author-detail__book">
            <UiButton unstyled class="mebook-author-detail__book-cover" :to="`/books/book/${book.id}`" :aria-label="`Открыть книгу ${book.title}`"><img v-if="book.coverAssetId" :src="`/api/v1/books/${book.id}/cover`" alt="" /><strong v-else>{{ book.title }}</strong></UiButton>
            <div class="mebook-author-detail__book-info"><p class="mebook-catalog-kicker">{{ book.authors.some(credit => credit.id === id && credit.role === 'CO_AUTHOR') ? 'В соавторстве' : 'Автор' }} · {{ book.fileMime === 'application/pdf' ? 'PDF' : book.fileMime === 'application/epub+zip' ? 'EPUB' : 'TXT' }}</p><h3>{{ book.title }}</h3><p v-if="book.description">{{ book.description }}</p><div class="mebook-author-detail__book-actions"><UiButton variant="ghost" :to="`/books/book/${book.id}`">О книге <SvgIcon name="arrow-up-right-1" /></UiButton><UiButton v-if="book.fileMime === 'application/pdf'" variant="secondary" :to="`/books/read/${book.id}`">Читать</UiButton></div></div>
          </UiCard>
        </div>
      </section>
    </template>
  </div></main>
</template>
