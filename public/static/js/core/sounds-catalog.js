/* ============================================================
   HexStream · sounds-catalog.js
   Catálogo de sonidos virales / memes estilo MyInstants + búsqueda
   ============================================================ */

export const TRENDING_SOUNDS = [
  {
    "id": "anime-wow",
    "name": "WoW",
    "url": "https://www.myinstants.com/media/sounds/anime-wow-sound-effect.mp3",
    "tag": "Trending"
  },
  {
    "id": "apple-pay-45496",
    "name": "Apple Pay",
    "url": "https://www.myinstants.com/media/sounds/applepay.mp3",
    "tag": "Trending"
  },
  {
    "id": "here-comes-the-money",
    "name": "Here Comes The Money",
    "url": "https://www.myinstants.com/media/sounds/money_2.mp3",
    "tag": "Trending"
  },
  {
    "id": "thanks-for-the-follow-33051",
    "name": "Thanks for the follow!",
    "url": "https://www.myinstants.com/media/sounds/follow_vrIWkAR.mp3",
    "tag": "Trending"
  },
  {
    "id": "michael-jackson-hee-hee-40277",
    "name": "Michael Jackson Hee Hee",
    "url": "https://www.myinstants.com/media/sounds/michael-jackson-hee-hee.mp3",
    "tag": "Trending"
  },
  {
    "id": "anime-ahh-73606",
    "name": "anime ahh",
    "url": "https://www.myinstants.com/media/sounds/anime-ahh.mp3",
    "tag": "Trending"
  },
  {
    "id": "fahhhhhhhhhhhhhh-3525",
    "name": "FAHHHHHHHHHH...",
    "url": "https://www.myinstants.com/media/sounds/fahhhhhhhhhhhhhh.mp3",
    "tag": "Trending"
  },
  {
    "id": "timer-end-53209",
    "name": "timer end",
    "url": "https://www.myinstants.com/media/sounds/times-up_MaszRfI.mp3",
    "tag": "Trending"
  },
  {
    "id": "dry-fart",
    "name": "Fart",
    "url": "https://www.myinstants.com/media/sounds/dry-fart_3.mp3",
    "tag": "Trending"
  },
  {
    "id": "vine-boom-sound-70972",
    "name": "Vine Boom",
    "url": "https://www.myinstants.com/media/sounds/vine-boom.mp3",
    "tag": "Trending"
  },
  {
    "id": "bruh",
    "name": "Bruh",
    "url": "https://www.myinstants.com/media/sounds/movie_1.mp3",
    "tag": "Trending"
  },
  {
    "id": "dj-airhorn",
    "name": "Airhorn",
    "url": "https://www.myinstants.com/media/sounds/dj-airhorn-sound-effect-kingbeatz_1.mp3",
    "tag": "Trending"
  },
  {
    "id": "cash-register-sound-effect-meme-mp3-69881",
    "name": "Ka-Ching",
    "url": "https://www.myinstants.com/media/sounds/cash-register-sound-effect-meme-mp3.mp3",
    "tag": "Trending"
  },
  {
    "id": "minecraft-level-up-sound",
    "name": "Level Up",
    "url": "https://www.myinstants.com/media/sounds/levelup.mp3",
    "tag": "Trending"
  },
  {
    "id": "sad-trombone",
    "name": "Sad Trombone",
    "url": "https://www.myinstants.com/media/sounds/sadtrombone.swf.mp3",
    "tag": "Trending"
  },
  {
    "id": "ba-dumm-tss-7305",
    "name": "Ba-Dum Tss",
    "url": "https://www.myinstants.com/media/sounds/ba-dum-tss_zeVX10M.mp3",
    "tag": "Trending"
  },
  {
    "id": "roblox-oof",
    "name": "OOF",
    "url": "https://www.myinstants.com/media/sounds/roblox-death-sound_1.mp3",
    "tag": "Trending"
  },
  {
    "id": "original-sheesh-92059",
    "name": "Sheesh",
    "url": "https://www.myinstants.com/media/sounds/original-sheesh.mp3",
    "tag": "Trending"
  },
  {
    "id": "fbi-open-up-3322",
    "name": "FBI Open Up",
    "url": "https://www.myinstants.com/media/sounds/fbi-open-up-sfx.mp3",
    "tag": "Trending"
  },
  {
    "id": "emotional-damage-meme-74555",
    "name": "Emotional Damage",
    "url": "https://www.myinstants.com/media/sounds/emotional-damage-meme.mp3",
    "tag": "Trending"
  },
  {
    "id": "mario-coin-sound",
    "name": "Mario Coin",
    "url": "https://www.myinstants.com/media/sounds/mario_coin_sound.mp3",
    "tag": "Trending"
  },
  {
    "id": "giga-chad-sigma-30228",
    "name": "Giga Chad",
    "url": "https://www.myinstants.com/media/sounds/giga-chad-sigma.mp3",
    "tag": "Trending"
  },
  {
    "id": "discord-notification-38119",
    "name": "Discord Ping",
    "url": "https://www.myinstants.com/media/sounds/discord-notification.mp3",
    "tag": "Trending"
  },
  {
    "id": "run-vine",
    "name": "Run!",
    "url": "https://www.myinstants.com/media/sounds/run-vine-sound-effect.mp3",
    "tag": "Trending"
  },
  {
    "id": "victory-sound",
    "name": "Victoria / Win",
    "url": "https://www.myinstants.com/media/sounds/victory_6.mp3",
    "tag": "Trending"
  }
];

export function filterLocalSounds(q) {
  if (!q) return TRENDING_SOUNDS;
  const norm = q.toLowerCase();
  return TRENDING_SOUNDS.filter((s) => s.name.toLowerCase().includes(norm) || s.id.toLowerCase().includes(norm));
}

export async function searchMyInstants(query, page = 1) {
  if (!query || !query.trim()) return TRENDING_SOUNDS;
  const cleanQ = query.trim();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const searchUrl = "https://myinstants.thakur.dev/api/search?q=" + encodeURIComponent(cleanQ) + "&page=" + page;
    const res = await fetch(searchUrl, {
      signal: ctrl.signal,
      headers: { "Accept": "application/json" },
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const list = (json.data || []).map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      tag: "MyInstants",
    }));
    return list.length ? list : filterLocalSounds(cleanQ);
  } catch (e) {
    return filterLocalSounds(cleanQ);
  }
}
