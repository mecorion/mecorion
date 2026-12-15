<script setup lang="ts">
import UiButton from "@mecorion-ui/UiButton.vue";
import UiCard from "@mecorion-ui/UiCard.vue";
import UiDialog from "@mecorion-ui/UiDialog.vue";
import UiEmptyState from "@mecorion-ui/UiEmptyState.vue";
import UiFilePicker from "@mecorion-ui/UiFilePicker.vue";
import UiForm from "@mecorion-ui/UiForm.vue";
import UiInput from "@mecorion-ui/UiInput.vue";
import UiSelect from "@mecorion-ui/UiSelect.vue";
import UiTabs from "@mecorion-ui/UiTabs.vue";
import UiTextarea from "@mecorion-ui/UiTextarea.vue";

definePageMeta({title: "Mecorion Book"});
type Author = {id: string; name: string; description: string | null; kind: string; status: string; bookCount: number; hasPhoto: boolean};
type Credit = {id: string; name: string; role: string};
type Book = {id: string; title: string; description: string | null; isbn13: string | null; languageCode: string | null; status: string; authors: Credit[]; fileAssetId: string | null; fileSize: number | null; fileMime: string | null; coverAssetId: string | null};
type Reference = {code: string; name: string};
const client = useAdminClient();
const auth = useAdminAuth();
const runtime = useRuntimeConfig();
const tab = ref("books");
const search = ref("");
const books = ref<Book[]>([]);
const authors = ref<Author[]>([]);
const languages = ref<Reference[]>([]);
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const notice = ref("");
const bookDialog = ref(false);
const authorDialog = ref(false);
const fileDialog = ref(false);
const editingId = ref("");
const fileTargetId = ref("");
const fileKind = ref<"file" | "cover">("file");
const extraFile = ref<File | null>(null);
const book = reactive({title: "", description: "", isbn13: "", languageCode: "", status: "ACTIVE", authorId: "", coauthorIds: [] as string[], file: null as File | null, cover: null as File | null});
const author = reactive({name: "", description: "", kindCode: "PERSON", status: "ACTIVE", photo: null as File | null});
const activeAuthors = computed(() => authors.value.filter(item => item.status === "ACTIVE"));
const authorOptions = computed(() => [{label: "Выберите автора", value: ""}, ...activeAuthors.value.map(item => ({label: item.name, value: item.id}))]);
const coauthorOptions = computed(() => [{label: "Выберите соавтора", value: ""}, ...activeAuthors.value.filter(item => item.id !== book.authorId).map(item => ({label: item.name, value: item.id}))]);
const languageOptions = computed(() => [{label: "Не указан", value: ""}, ...languages.value.map(item => ({label: item.name, value: item.code}))]);
const tabs = computed(() => [{label: "Книги", value: "books", count: books.value.length}, {label: "Авторы", value: "authors", count: authors.value.length}]);
const bookAccept = ".epub,.pdf,.txt,application/epub+zip,application/pdf,text/plain";

async function load() {
  loading.value = true; error.value = "";
  try {
    const query = new URLSearchParams({limit: "200"});
    if (search.value.trim()) query.set("q", search.value.trim());
    const [bookResult, authorResult, refs] = await Promise.all([
      client.request<{items: Book[]}>(`/api/v1/admin/books?${query}`),
      client.request<{items: Author[]}>(`/api/v1/admin/books/authors?${query}`),
      client.request<{languages: Reference[]}>("/api/v1/admin/books/references"),
    ]);
    books.value = bookResult.items; authors.value = authorResult.items; languages.value = refs.languages;
  } catch (caught: any) { error.value = caught.message || "Не удалось загрузить каталог книг"; }
  finally { loading.value = false; }
}
onMounted(load);

function newAuthor() {
  editingId.value = ""; Object.assign(author, {name: "", description: "", kindCode: "PERSON", status: "ACTIVE", photo: null});
  error.value = ""; authorDialog.value = true;
}
function editAuthor(item: Author) {
  editingId.value = item.id; Object.assign(author, {name: item.name, description: item.description || "", kindCode: item.kind, status: item.status, photo: null});
  error.value = ""; authorDialog.value = true;
}
function newBook() {
  editingId.value = ""; Object.assign(book, {title: "", description: "", isbn13: "", languageCode: "", status: "ACTIVE", authorId: "", coauthorIds: [], file: null, cover: null});
  error.value = ""; bookDialog.value = true;
}
function editBook(item: Book) {
  editingId.value = item.id;
  Object.assign(book, {title: item.title, description: item.description || "", isbn13: item.isbn13 || "", languageCode: item.languageCode || "", status: item.status, authorId: item.authors.find(credit => credit.role === "AUTHOR")?.id || "", coauthorIds: item.authors.filter(credit => credit.role === "CO_AUTHOR").map(credit => credit.id), file: null, cover: null});
  error.value = ""; bookDialog.value = true;
}
function addCoauthor() { if (book.coauthorIds.length < 19) book.coauthorIds = [...book.coauthorIds, ""]; }
function setCoauthor(index: number, id: string) { book.coauthorIds = book.coauthorIds.map((value, position) => position === index ? id : value); }
function removeCoauthor(index: number) { book.coauthorIds = book.coauthorIds.filter((_, position) => position !== index); }
function validateBook() {
  if (!book.title.trim()) throw new Error("Укажите название книги");
  if (!book.authorId) throw new Error("Выберите основного автора");
  if (book.coauthorIds.some(id => !id || id === book.authorId) || new Set(book.coauthorIds).size !== book.coauthorIds.length) throw new Error("Выберите разных соавторов");
  if (book.isbn13 && !/^[0-9]{13}$/.test(book.isbn13)) throw new Error("ISBN-13 должен содержать 13 цифр");
}
async function saveAuthor() {
  saving.value = true; error.value = "";
  try {
    const saved = await client.request<{id?: string}>(editingId.value ? `/api/v1/admin/books/authors/${editingId.value}` : "/api/v1/admin/books/authors", {method: editingId.value ? "PATCH" : "POST", body: JSON.stringify({name: author.name, description: author.description.trim() || null, kindCode: author.kindCode, status: author.status})});
    if (author.photo) {
      const body = new FormData(); body.append("file", author.photo);
      try { await client.request(`/api/v1/admin/books/authors/${editingId.value || saved.id}/photo`, {method: "POST", body}); }
      catch { notice.value = "Автор сохранён, но фото не загрузилось. Откройте автора и попробуйте снова."; }
    }
    authorDialog.value = false; await load();
  } catch (caught: any) { error.value = caught.message || "Не удалось сохранить автора"; }
  finally { saving.value = false; }
}
async function saveBook() {
  saving.value = true; error.value = ""; notice.value = "";
  try {
    validateBook();
    if (editingId.value) {
      await client.request(`/api/v1/admin/books/${editingId.value}`, {method: "PATCH", body: JSON.stringify({title: book.title, description: book.description || null, isbn13: book.isbn13 || null, languageCode: book.languageCode || null, status: book.status, authorId: book.authorId, coauthorIds: book.coauthorIds})});
    } else {
      if (!book.file) throw new Error("Выберите EPUB, PDF или TXT файл книги");
      const body = new FormData();
      body.append("title", book.title.trim()); body.append("description", book.description.trim());
      body.append("isbn13", book.isbn13.trim()); body.append("languageCode", book.languageCode);
      body.append("status", book.status); body.append("authorId", book.authorId);
      body.append("coauthorIds", book.coauthorIds.join(",")); body.append("file", book.file);
      const created = await client.request<{id: string}>("/api/v1/admin/books/upload", {method: "POST", body});
      if (book.cover) {
        try { const cover = new FormData(); cover.append("file", book.cover); await client.request(`/api/v1/admin/books/${created.id}/cover`, {method: "POST", body: cover}); }
        catch { notice.value = "Книга загружена, но обложка не сохранилась. Добавьте её из списка книг."; }
      }
    }
    bookDialog.value = false; await load();
  } catch (caught: any) { error.value = caught.message || "Не удалось сохранить книгу"; }
  finally { saving.value = false; }
}
watch(() => book.file, (file) => {
  if (file && !book.title.trim()) book.title = file.name.replace(/\.(epub|pdf|txt)$/i, "").replace(/[_-]+/g, " ").trim();
});
function openFile(item: Book, kind: "file" | "cover") {
  fileTargetId.value = item.id; fileKind.value = kind; extraFile.value = null; error.value = ""; fileDialog.value = true;
}
async function saveFile() {
  if (!extraFile.value) { error.value = "Выберите файл"; return; }
  saving.value = true; error.value = "";
  try {
    const body = new FormData(); body.append("file", extraFile.value);
    await client.request(`/api/v1/admin/books/${fileTargetId.value}/${fileKind.value}`, {method: "POST", body});
    fileDialog.value = false; await load();
  } catch (caught: any) { error.value = caught.message || "Не удалось загрузить файл"; }
  finally { saving.value = false; }
}
async function downloadBook(item: Book) {
  error.value = "";
  try {
    const base = String(runtime.public.mecorionApiUrl).replace(/\/+$/, "");
    const response = await fetch(`${base}/api/v1/admin/books/${item.id}/file`, {credentials: "include", headers: auth.session.value?.token ? {Authorization: `Bearer ${auth.session.value.token}`} : {}});
    if (!response.ok) throw new Error("Не удалось скачать файл книги");
    const blob = await response.blob();
    const ext = item.fileMime === "application/pdf" ? ".pdf" : item.fileMime === "application/epub+zip" ? ".epub" : ".txt";
    const url = URL.createObjectURL(blob); const link = document.createElement("a");
    link.href = url; link.download = item.title.replace(/[\\/:*?"<>|]/g, "_") + ext; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (caught: any) { error.value = caught.message || "Не удалось скачать книгу"; }
}
function fileLabel(item: Book) {
  if (!item.fileAssetId) return "Файл не загружен";
  const format = item.fileMime === "application/pdf" ? "PDF" : item.fileMime === "application/epub+zip" ? "EPUB" : "TXT";
  return format + " · " + Math.max(1, Math.round(Number(item.fileSize || 0) / 1024)) + " КБ";
}
</script>

<template>
  <div class="admin-page admin-books">
    <header class="admin-page__heading">
      <div><p class="admin-eyebrow">Mecorion Book</p><h1 class="text-title">Книги и авторы</h1><p class="text-subtitle">Загрузите EPUB, PDF или TXT, назначьте автора и соавторов.</p></div>
      <div class="admin-actions"><UiButton variant="outline" :loading="loading" @click="load">Обновить</UiButton><UiButton variant="primary" @click="tab === 'authors' ? newAuthor() : newBook()">{{ tab === "authors" ? "Добавить автора" : "Загрузить книгу" }}</UiButton></div>
    </header>
    <UiCard title="Каталог книг" description="Опубликованная книга появляется в Mecorion Book после загрузки файла.">
      <UiTabs v-model="tab" :items="tabs" />
      <div class="admin-toolbar"><UiInput v-model="search" label="Поиск" placeholder="Название книги или имя автора" @keyup.enter="load" /><UiButton variant="outline" :loading="loading" @click="load">Найти</UiButton></div>
    </UiCard>
    <p v-if="notice" class="admin-error" role="status">{{ notice }}</p>
    <p v-if="error && !bookDialog && !authorDialog && !fileDialog" class="admin-error" role="alert">{{ error }}</p>
    <UiCard v-if="loading" title="Загружаем каталог…" />
    <UiEmptyState v-else-if="tab === 'books' && !books.length" title="Книг пока нет" description="Сначала добавьте автора, затем загрузите книгу." />
    <UiEmptyState v-else-if="tab === 'authors' && !authors.length" title="Авторов пока нет" description="Создайте автора, чтобы связать с ним первую книгу." />
    <section v-else-if="tab === 'authors'" class="admin-list">
      <UiCard v-for="item in authors" :key="item.id" class="admin-list-item" raw>
        <div class="admin-list-item__main"><img v-if="item.hasPhoto && item.status === 'ACTIVE'" class="admin-books__author-photo" :src="`/api/v1/books/authors/${item.id}/photo`" :alt="`Фото ${item.name}`" /><h3>{{ item.name }}</h3><p class="mc-text-sm">{{ item.description || "Биография не указана" }}</p><div class="admin-meta"><span class="mc-chip">{{ item.status }}</span><span class="mc-chip">{{ item.kind }}</span><span class="mc-chip">{{ item.bookCount }} книг</span><span v-if="item.hasPhoto" class="mc-chip">Фото</span></div></div>
        <div class="admin-actions"><UiButton size="sm" variant="outline" @click="editAuthor(item)">Изменить</UiButton></div>
      </UiCard>
    </section>
    <section v-else class="admin-list">
      <UiCard v-for="item in books" :key="item.id" class="admin-list-item" raw>
        <div class="admin-list-item__main"><h3>{{ item.title }}</h3><p class="mc-text-sm">{{ item.authors.map(credit => credit.name).join(", ") }}</p><p v-if="item.description" class="mc-text-sm">{{ item.description }}</p><div class="admin-meta"><span class="mc-chip">{{ item.status }}</span><span class="mc-chip">{{ fileLabel(item) }}</span><span v-if="item.coverAssetId" class="mc-chip">Обложка</span><span v-if="item.isbn13" class="mc-chip">ISBN {{ item.isbn13 }}</span></div></div>
        <div class="admin-actions"><UiButton size="sm" variant="outline" @click="editBook(item)">Изменить</UiButton><UiButton size="sm" variant="outline" @click="openFile(item, 'file')">{{ item.fileAssetId ? "Заменить файл" : "Добавить файл" }}</UiButton><UiButton size="sm" variant="outline" @click="openFile(item, 'cover')">Обложка</UiButton><UiButton v-if="item.fileAssetId" size="sm" variant="ghost" @click="downloadBook(item)">Скачать</UiButton></div>
      </UiCard>
    </section>

    <UiDialog v-model="authorDialog" :title="editingId ? 'Изменить автора' : 'Новый автор'" size="lg">
      <UiForm :loading="saving" :error="error" @submit="saveAuthor">
        <UiInput v-model="author.name" label="Имя автора *" required />
        <UiSelect v-model="author.kindCode" label="Тип" :options="[{label: 'Человек', value: 'PERSON'}, {label: 'Группа', value: 'GROUP'}, {label: 'Организация', value: 'ORGANIZATION'}]" />
        <UiSelect v-model="author.status" label="Статус" :options="[{label: 'Активен', value: 'ACTIVE'}, {label: 'Черновик', value: 'DRAFT'}, {label: 'Выведен', value: 'RETIRED'}]" />
        <UiTextarea v-model="author.description" label="Биография" rows="8" maxlength="20000" />
        <UiFilePicker v-model="author.photo" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" :max-size="10485760" label="Фото автора" description="JPG, PNG или WebP · до 10 МБ" />
        <template #actions><UiButton variant="ghost" @click="authorDialog = false">Отмена</UiButton><UiButton type="submit" :loading="saving">Сохранить</UiButton></template>
      </UiForm>
    </UiDialog>
    <UiDialog v-model="bookDialog" :title="editingId ? 'Изменить книгу' : 'Загрузить книгу'" size="lg" sticky-footer>
      <UiForm :loading="saving" :error="error" @submit="saveBook">
        <UiFilePicker v-if="!editingId" v-model="book.file" :accept="bookAccept" :max-size="268435456" label="Файл книги *" description="EPUB, PDF или TXT · до 256 МБ" />
        <UiInput v-model="book.title" label="Название книги *" required />
        <UiSelect v-model="book.authorId" label="Основной автор *" :options="authorOptions" />
        <div v-for="(coauthorId, index) in book.coauthorIds" :key="index" class="admin-books__coauthor">
          <UiSelect :model-value="coauthorId" :label="`Соавтор ${index + 1}`" :options="coauthorOptions" @update:model-value="setCoauthor(index, String($event))" />
          <UiButton variant="ghost" size="sm" type="button" @click="removeCoauthor(index)">Убрать</UiButton>
        </div>
        <UiButton variant="outline" size="sm" type="button" :disabled="book.coauthorIds.length >= 19" @click="addCoauthor">Добавить соавтора</UiButton>
        <UiTextarea v-model="book.description" label="Описание" rows="4" />
        <div class="mc-form-grid"><UiSelect v-model="book.languageCode" label="Язык" :options="languageOptions" /><UiInput v-model="book.isbn13" label="ISBN-13 (необязательно)" maxlength="13" inputmode="numeric" /></div>
        <UiSelect v-model="book.status" label="Публикация" :options="[{label: 'Опубликовать', value: 'ACTIVE'}, {label: 'Черновик', value: 'DRAFT'}]" />
        <UiFilePicker v-if="!editingId" v-model="book.cover" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" :max-size="20971520" label="Обложка (необязательно)" />
        <template #actions><UiButton variant="ghost" @click="bookDialog = false">Отмена</UiButton><UiButton type="submit" :loading="saving" :disabled="!editingId && !book.file">{{ editingId ? "Сохранить" : "Загрузить книгу" }}</UiButton></template>
      </UiForm>
    </UiDialog>
    <UiDialog v-model="fileDialog" :title="fileKind === 'cover' ? 'Обложка книги' : 'Файл книги'" size="lg">
      <UiForm :loading="saving" :error="error" @submit="saveFile">
        <UiFilePicker v-model="extraFile" :accept="fileKind === 'cover' ? '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp' : bookAccept" :max-size="fileKind === 'cover' ? 20971520 : 268435456" :label="fileKind === 'cover' ? 'Выберите обложку' : 'Выберите EPUB, PDF или TXT'" />
        <template #actions><UiButton variant="ghost" @click="fileDialog = false">Отмена</UiButton><UiButton type="submit" :loading="saving" :disabled="!extraFile">Загрузить</UiButton></template>
      </UiForm>
    </UiDialog>
  </div>
</template>

<style scoped>
.admin-books {min-width: 0;}
.admin-books__coauthor {display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: var(--mc-space-2); min-width: 0;}
.admin-books__coauthor > button {margin-bottom: var(--mc-space-1);}
.admin-books__author-photo {float: left; width: 72px; height: 72px; object-fit: cover; border-radius: var(--mc-radius-md); margin: 0 var(--mc-space-3) var(--mc-space-2) 0;}
.admin-books :deep(.admin-list-item__main) {min-width: 0; overflow-wrap: anywhere;}
.admin-books :deep(.admin-actions) {flex-wrap: wrap;}
@media (max-width: 360px) {.admin-books__coauthor {grid-template-columns: minmax(0, 1fr);} .admin-books__coauthor > button {justify-self: start;}}
</style>
