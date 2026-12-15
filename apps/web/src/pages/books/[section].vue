<script setup>
import BooksServiceView from "@/components/books/BooksServiceView.vue";
import {getBookServicePublications} from "@/spaces/spaces.mock.js";
definePageMeta({
  workspace: true,
  requiresAuth: true,
  validate: route => route.params.section === "search" || getBookServicePublications().some(book => book.id === route.params.section),
});
</script>

<template><BooksServiceView /></template>
