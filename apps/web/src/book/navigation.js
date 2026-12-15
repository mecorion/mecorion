import {computed} from "vue";
import {useBookLibrary} from "@/book/libraryState.js";
import {useContextNavigation} from "@/navigation/contextNavigation.js";

// One service navigation for the catalog, detail page and reader.
export function useBookNavigation(activeId) {
  const library = useBookLibrary();
  useContextNavigation({
    title: "Mecorion",
    subtitle: "Books",
    accent: "#f2b84b",
    accentStrong: "#ffd36d",
    activeId,
    groups: computed(() => [{label: null, navLabel: "Разделы Books", items: [
      {id: "home", icon: "home", title: "Главная", route: "/books"},
      {id: "library", icon: "book", title: "Библиотека", route: "/books/library"},
      {id: "authors", icon: "users", title: "Авторы", route: "/books/authors"},
      {id: "favorites", icon: "heart", title: `Избранное · ${library.favorites.value.length}`, route: "/books/favorites"},
      {id: "bookmarks", icon: "book", title: "Закладки", route: "/books/bookmarks"},
      {id: "reading", icon: "book", title: "Читаю сейчас", route: "/books/reading"},
    ]}]),
  });
}
