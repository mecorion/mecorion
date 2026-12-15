import {musicPlaylists, musicTracks} from "@/music/catalog.js";

const normalize = (value) => String(value ?? "").trim().toLocaleLowerCase("ru");
// Демонстрационная статистика для локального каталога до подключения Music API.
const demoMonthlyListeners = {"Исполнитель 1": 12500, "Исполнитель 2": 8300, "Исполнитель 3": 4700};

function groupTracks(tracks, type, getKey) {
  const groups = new Map();
  for (const track of tracks) {
    const key = getKey(track);
    let group = groups.get(key);
    if (!group) {
      group = {
        id: `${type}-${key}`,
        type,
        title: type === "artist" ? track.artist : track.album,
        subtitle: type === "artist" ? "Исполнитель" : track.artist,
        cover: track.cover,
        year: track.year,
        monthlyListeners: demoMonthlyListeners[track.artist] ?? 0,
        tracks: [],
      };
      groups.set(key, group);
    }
    group.tracks.push(track);
  }
  return [...groups.values()];
}

const searchPlaylists = musicPlaylists.map((playlist) => ({
  ...playlist,
  type: "playlist",
  subtitle: "Плейлист",
}));

export function searchMusic(query, catalog = musicTracks) {
  const needle = normalize(query);
  if (!needle) return {tracks: [], artists: [], albums: [], playlists: [], podcasts: [], all: []};

  const tracks = catalog.filter((track) => normalize([track.title, track.artist, track.album].join(" ")).includes(needle));
  const artists = groupTracks(catalog, "artist", track => track.artist).filter((artist) => normalize(artist.title).includes(needle));
  const albums = groupTracks(catalog, "album", track => JSON.stringify([track.artist, track.album])).filter((album) => normalize([album.title, album.subtitle].join(" ")).includes(needle));
  const playlists = searchPlaylists.filter((playlist) => normalize([playlist.title, playlist.description].join(" ")).includes(needle));
  const all = [
    ...artists,
    ...tracks.map((track) => ({...track, type: "track", subtitle: `Трек · ${track.artist}`})),
    ...albums,
    ...playlists,
  ];
  return {tracks, artists, albums, playlists, podcasts: [], all};
}

export function searchSuggestions(query, limit = 5, catalog = musicTracks) {
  return searchMusic(query, catalog).all.slice(0, limit).map((item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    subtitle: item.subtitle,
    cover: item.cover,
  }));
}
