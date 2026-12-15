<script setup lang="ts">
import UiButton from "@mecorion-ui/UiButton.vue";
import UiSelect from "@mecorion-ui/UiSelect.vue";

export type MusicCredits = {
  primaryArtistId: string;
  collaboratorIds: string[];
  featuredArtistIds: string[];
  producerId: string;
};

const model = defineModel<MusicCredits>({required: true});
defineProps<{artists: {label: string; value: string}[]; producers: {label: string; value: string}[]}>();

function update(field: keyof MusicCredits, value: string | string[]) {
  model.value = {...model.value, [field]: value};
}
function add(field: "collaboratorIds" | "featuredArtistIds") {
  update(field, [...model.value[field], ""]);
}
function setAt(field: "collaboratorIds" | "featuredArtistIds", index: number, value: string) {
  const next = [...model.value[field]];
  next[index] = value;
  update(field, next);
}
function removeAt(field: "collaboratorIds" | "featuredArtistIds", index: number) {
  update(field, model.value[field].filter((_, position) => position !== index));
}
</script>

<template>
  <div class="music-credits-fields">
    <UiSelect :model-value="model.primaryArtistId" label="Основной исполнитель *" :options="[{label: 'Выберите исполнителя', value: ''}, ...artists]" @update:model-value="update('primaryArtistId', String($event))" />
    <div v-for="(artistId, index) in model.collaboratorIds" :key="`collaborator-${index}`" class="music-credits-fields__row">
      <UiSelect :model-value="artistId" :label="`Совместный исполнитель ${index + 1}`" :options="[{label: 'Выберите исполнителя', value: ''}, ...artists]" @update:model-value="setAt('collaboratorIds', index, String($event))" />
      <UiButton variant="ghost" size="sm" type="button" :aria-label="`Убрать совместного исполнителя ${index + 1}`" @click="removeAt('collaboratorIds', index)">Убрать</UiButton>
    </div>
    <UiButton variant="outline" size="sm" type="button" :disabled="model.collaboratorIds.length >= 19" @click="add('collaboratorIds')">Добавить совместного исполнителя</UiButton>
    <div v-for="(artistId, index) in model.featuredArtistIds" :key="`featured-${index}`" class="music-credits-fields__row">
      <UiSelect :model-value="artistId" :label="`Фит ${index + 1}`" :options="[{label: 'Выберите исполнителя', value: ''}, ...artists]" @update:model-value="setAt('featuredArtistIds', index, String($event))" />
      <UiButton variant="ghost" size="sm" type="button" :aria-label="`Убрать фит ${index + 1}`" @click="removeAt('featuredArtistIds', index)">Убрать</UiButton>
    </div>
    <UiButton variant="outline" size="sm" type="button" :disabled="model.featuredArtistIds.length >= 20" @click="add('featuredArtistIds')">Добавить фит</UiButton>
    <UiSelect :model-value="model.producerId" label="Продюсер (необязательно)" :options="[{label: 'Не указан', value: ''}, ...producers]" @update:model-value="update('producerId', String($event))" />
    <p class="mc-text-sm">Совместные исполнители и фиты будут указаны в карточке трека. Продюсер сохраняется отдельно в титрах.</p>
  </div>
</template>

<style scoped>
.music-credits-fields {display: grid; min-width: 0; gap: var(--mc-space-3);}
.music-credits-fields__row {display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; min-width: 0; gap: var(--mc-space-2);}
.music-credits-fields > button {justify-self: start; max-width: 100%; white-space: normal;}
.music-credits-fields__row > button {margin-bottom: var(--mc-space-1);}
.music-credits-fields p {margin: 0; overflow-wrap: anywhere;}
@media (max-width: 360px) {
  .music-credits-fields__row {grid-template-columns: minmax(0, 1fr);}
  .music-credits-fields__row > button {justify-self: start;}
}
</style>
