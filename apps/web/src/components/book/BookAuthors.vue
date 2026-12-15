<script setup>
import {computed, onMounted, ref} from "vue";
import {useRoute} from "#imports";
import SvgIcon from "@/components/SvgIcon.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiCard from "@/components/ui/UiCard.vue";
import UiEmptyState from "@/components/ui/UiEmptyState.vue";
import UiSelect from "@/components/ui/UiSelect.vue";
import {useBookNavigation} from "@/book/navigation.js";

const route = useRoute();
const authors = ref([]);
const loading = ref(true);
const error = ref("");
const kind = ref("all");
const role = ref("all");
const minBooks = ref("all");
const sort = ref("name");
const query = computed(() => typeof route.query.q === "string" ? route.query.q.trim().toLocaleLowerCase("ru-RU") : "");
const filteredAuthors = computed(() => {
  const items = authors.value.filter(author =>
    (!query.value || `${author.name} ${author.description || ""}`.toLocaleLowerCase("ru-RU").includes(query.value)) &&
    (kind.value === "all" || author.kind === kind.value) &&
    (role.value === "all" || (role.value === "primary" ? author.primaryBookCount > 0 : author.coauthorBookCount > 0)) &&
    (minBooks.value === "all" || author.bookCount >= Number(minBooks.value))
  );
  const collator = new Intl.Collator("ru-RU", {sensitivity: "base"});
  return items.sort((a, b) => sort.value === "books-desc" ? b.bookCount - a.bookCount || collator.compare(a.name, b.name)
    : sort.value === "books-asc" ? a.bookCount - b.bookCount || collator.compare(a.name, b.name)
      : sort.value === "name-desc" ? collator.compare(b.name, a.name) : collator.compare(a.name, b.name));
});
const activeFilters = computed(() => kind.value !== "all" || role.value !== "all" || minBooks.value !== "all");
const kindOptions = [
  {value: "all", label: "Все типы"}, {value: "PERSON", label: "Люди"},
  {value: "GROUP", label: "Группы"}, {value: "ORGANIZATION", label: "Организации"},
];
const roleOptions = [
  {value: "all", label: "Любая роль"}, {value: "primary", label: "Основной автор"},
  {value: "coauthor", label: "Соавтор"},
];
const minBookOptions = [
  {value: "all", label: "Любое количество"}, {value: "2", label: "От 2 книг"}, {value: "5", label: "От 5 книг"},
];
const sortOptions = [
  {value: "name", label: "Имя: А–Я"}, {value: "name-desc", label: "Имя: Я–А"},
  {value: "books-desc", label: "Больше книг"}, {value: "books-asc", label: "Меньше книг"},
];
function kindName(value) { return {PERSON: "Автор", GROUP: "Группа авторов", ORGANIZATION: "Организация"}[value] || "Автор"; }
function initials(name) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toLocaleUpperCase("ru-RU"); }
function bookCountLabel(count) { return `${count} ${count % 10 === 1 && count % 100 !== 11 ? "книга" : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14) ? "книги" : "книг"}`; }
function resetFilters() { kind.value = "all"; role.value = "all"; minBooks.value = "all"; sort.value = "name"; }
async function loadAuthors() {
  loading.value = true;
  error.value = "";
  try {
    const response = await fetch("/api/v1/books/authors", {credentials: "include"});
    if (!response.ok) throw new Error("Не удалось загрузить авторов");
    const payload = await response.json();
    authors.value = Array.isArray(payload.items) ? payload.items : [];
  } catch (caught) { error.value = caught.message || "Не удалось загрузить авторов"; }
  finally { loading.value = false; }
}
onMounted(loadAuthors);
useBookNavigation("authors");
</script>

<template>
  <main class="mebook-app mebook-catalog-app"><div class="mebook-catalog-content">
    <header class="mebook-authors-hero">
      <div><p class="mebook-catalog-kicker">Mecorion Book · Люди и истории</p><h1>Авторы</h1><p>Знакомьтесь с авторами опубликованных книг и находите их работы.</p></div>
      <div class="mebook-authors-hero__number" aria-label="Количество авторов"><strong>{{ authors.length }}</strong><span>авторов в каталоге</span></div>
    </header>
    <div class="mebook-authors-layout">
      <aside class="mebook-author-filters" aria-label="Фильтры авторов">
        <div class="mebook-author-filters__heading"><div><SvgIcon name="filter" /><h2>Фильтры</h2></div><UiButton v-if="activeFilters" variant="ghost" size="sm" @click="resetFilters">Сбросить</UiButton></div>
        <div class="mebook-author-filters__fields">
          <UiSelect v-model="kind" label="Тип автора" :options="kindOptions" />
          <UiSelect v-model="role" label="Участие в книге" :options="roleOptions" />
          <UiSelect v-model="minBooks" label="Количество книг" :options="minBookOptions" />
          <UiSelect v-model="sort" label="Сортировка" :options="sortOptions" />
        </div>
        <div class="mebook-author-filters__future"><p>Скоро появятся</p><UiSelect label="Страна" placeholder="Скоро" disabled /><UiSelect label="Жанр" placeholder="Скоро" disabled /><UiSelect label="Эпоха" placeholder="Скоро" disabled /></div>
      </aside>
      <section class="mebook-authors-results" aria-labelledby="mebook-authors-results-title">
        <div class="mebook-authors-results__heading"><div><p class="mebook-catalog-kicker">Имена Mecorion</p><h2 id="mebook-authors-results-title">Все авторы</h2></div><span v-if="!loading && !error">{{ filteredAuthors.length }} из {{ authors.length }}</span></div>
        <p v-if="loading" role="status">Загружаем авторов…</p>
        <UiEmptyState v-else-if="error" title="Авторы недоступны" :description="error"><template #actions><UiButton @click="loadAuthors">Повторить</UiButton></template></UiEmptyState>
        <div v-else-if="filteredAuthors.length" class="mebook-authors-grid">
          <UiCard v-for="author in filteredAuthors" :key="author.id" raw unstyled class="mebook-author-card">
            <div class="mebook-author-card__avatar"><img v-if="author.hasPhoto" :src="`/api/v1/books/authors/${author.id}/photo`" :alt="`Фото ${author.name}`" /><span v-else aria-hidden="true">{{ initials(author.name) }}</span></div>
            <div class="mebook-author-card__body"><p class="mebook-catalog-kicker">{{ kindName(author.kind) }}</p><h3>{{ author.name }}</h3><p class="mebook-author-card__description">{{ author.description || 'Книги этого автора уже доступны в Mecorion Book.' }}</p>
              <div class="mebook-author-card__meta"><span>{{ bookCountLabel(author.bookCount) }}</span><span v-if="author.coauthorBookCount">Соавторство</span></div>
              <UiButton variant="ghost" :to="`/books/author/${author.id}`">Об авторе и книгах <SvgIcon name="arrow-up-right-1" /></UiButton>
            </div>
          </UiCard>
        </div>
        <UiEmptyState v-else :title="authors.length ? 'Авторы не найдены' : 'Авторов пока нет'" :description="authors.length ? 'Попробуйте другой запрос или сбросьте фильтры.' : 'Авторы опубликованных книг появятся здесь.'"><template v-if="activeFilters" #actions><UiButton @click="resetFilters">Сбросить фильтры</UiButton></template></UiEmptyState>
      </section>
    </div>
  </div></main>
</template>
