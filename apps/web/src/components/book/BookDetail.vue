<script setup>
import {computed, onMounted, ref} from "vue";
import {useRoute, useRouter} from "#imports";
import SvgIcon from "@/components/SvgIcon.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiEmptyState from "@/components/ui/UiEmptyState.vue";
import {useBookLibrary} from "@/book/libraryState.js";
import {useBookNavigation} from "@/book/navigation.js";

const route = useRoute();
const router = useRouter();
const id = String(route.params.id);
const book = ref(null);
const loading = ref(true);
const error = ref("");
const library = useBookLibrary();
const author = computed(() => book.value?.authors?.map(item => item.name).join(", ") || "Автор не указан");
const fileKind = computed(() => book.value?.fileMime === "application/pdf" ? "PDF" : book.value?.fileMime === "application/epub+zip" ? "EPUB" : "TXT");
const fileSize = computed(() => book.value?.fileSize ? `${(Number(book.value.fileSize) / 1024 / 1024).toFixed(1)} МБ` : "");
const savedPage = computed(() => library.progress.value[id]?.page || 1);
const readLink = computed(() => ({path: `/books/read/${id}`, query: {page: savedPage.value > 1 ? savedPage.value : undefined, screen: library.progress.value[id]?.screen || undefined, mode: library.progress.value[id]?.mode === "original" ? "original" : undefined}}));
function goBack() {
  const previous = window.history.state?.back;
  if (typeof previous === "string" && previous.startsWith("/books")) router.back();
  else router.push("/books/library");
}
useBookNavigation("library");
onMounted(async () => {
  library.hydrate();
  try {
    const response = await fetch(`/api/v1/books/${id}`, {credentials: "include"});
    if (!response.ok) throw new Error(response.status === 404 ? "Книга не найдена или ещё не опубликована" : "Не удалось загрузить книгу");
    book.value = await response.json();
  } catch (caught) { error.value = caught.message || "Не удалось загрузить книгу"; }
  finally { loading.value = false; }
});
</script>

<template>
  <main class="mebook-app mebook-catalog-app"><div class="mebook-catalog-content">
    <UiButton variant="ghost" size="sm" class="mebook-back" @click="goBack"><SvgIcon name="chevron-right" class="mebook-chevron--back" /> Назад</UiButton>
    <p v-if="loading" role="status">Загружаем книгу…</p>
    <UiEmptyState v-else-if="error" title="Книга недоступна" :description="error"><template #actions><UiButton to="/books/library">К библиотеке</UiButton></template></UiEmptyState>
    <article v-else class="mebook-detail">
      <div class="mebook-detail__cover" aria-hidden="true"><img v-if="book.coverAssetId" :src="`/api/v1/books/${id}/cover`" alt="" /><template v-else><span>{{ author }}</span><strong>{{ book.title }}</strong><small>Mecorion Book</small></template></div>
      <div class="mebook-detail__body"><p class="mebook-catalog-kicker">Книга · {{ fileKind }}</p><h1>{{ book.title }}</h1><p class="mebook-detail__authors"><template v-if="book.authors?.length"><template v-for="(credit, index) in book.authors" :key="credit.id"><span v-if="index">, </span><UiButton unstyled :to="`/books/author/${credit.id}`">{{ credit.name }}</UiButton></template></template><template v-else>{{ author }}</template></p>
        <div class="mebook-detail__facts"><span v-if="book.languageCode">{{ book.languageCode.toUpperCase() }}</span><span v-if="book.isbn13">ISBN {{ book.isbn13 }}</span><span v-if="fileSize">{{ fileSize }}</span></div>
        <p v-if="book.description" class="mebook-detail__description">{{ book.description }}</p>
        <div class="mebook-detail__actions"><UiButton v-if="fileKind === 'PDF'" :to="readLink"><SvgIcon name="book" /> {{ savedPage > 1 ? 'Продолжить чтение' : 'Читать' }}</UiButton><UiButton variant="secondary" :href="`/api/v1/books/${id}/file?download=true`"><SvgIcon name="download" /> Скачать {{ fileKind }}</UiButton><UiButton variant="ghost" :aria-pressed="library.isFavorite(id)" @click="library.toggleFavorite(id)"><SvgIcon name="heart" /> {{ library.isFavorite(id) ? 'В избранном' : 'В избранное' }}</UiButton></div>
        <p v-if="fileKind !== 'PDF'" class="mebook-detail__note">Чтение в браузере сейчас доступно для PDF. Этот файл можно скачать.</p>
      </div>
    </article>
  </div></main>
</template>
