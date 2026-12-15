<script setup>
import BooksServiceView from "@/components/books/BooksServiceView.vue";
definePageMeta({
  workspace: true,
  requiresAuth: true,
  validate: route => !route.params.section || ['library', 'bookmarks', 'search'].includes(route.params.section),
});
</script>

<template><BooksServiceView /></template>
