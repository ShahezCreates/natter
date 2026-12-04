// Original sticker packs drawn as SVG, so they ship with the app and cost nothing to send:
// a sticker message only carries its pack and id.
const face = (color, eyes, mouth, extra = '') => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
  <path d="M80 10c40 0 66 22 68 62 2 44-26 76-68 76S10 118 12 74C14 34 40 10 80 10z" fill="${color}" stroke="#fff" stroke-width="8"/>
  ${eyes}${mouth}${extra}
</svg>`;
const dotEyes = '<circle cx="58" cy="70" r="9" fill="#1e1b4b"/><circle cx="102" cy="70" r="9" fill="#1e1b4b"/><circle cx="61" cy="67" r="3" fill="#fff"/><circle cx="105" cy="67" r="3" fill="#fff"/>';
const happyEyes = '<path d="M46 72q12-14 24 0M90 72q12-14 24 0" stroke="#1e1b4b" stroke-width="7" fill="none" stroke-linecap="round"/>';
const heartEyes = '<path d="M58 82l-13-13a8 8 0 0 1 13-9 8 8 0 0 1 13 9z M102 82l-13-13a8 8 0 0 1 13-9 8 8 0 0 1 13 9z" fill="#e11d48"/>';
const sleepyEyes = '<path d="M46 72h24M90 72h24" stroke="#1e1b4b" stroke-width="7" stroke-linecap="round"/>';
const winkEyes = '<circle cx="58" cy="70" r="9" fill="#1e1b4b"/><path d="M90 72q12-12 24 0" stroke="#1e1b4b" stroke-width="7" fill="none" stroke-linecap="round"/>';
const smile = '<path d="M54 100q26 26 52 0" stroke="#1e1b4b" stroke-width="7" fill="none" stroke-linecap="round"/>';
const grin = '<path d="M50 96h60q0 30-30 30t-30-30z" fill="#1e1b4b"/><path d="M60 112q20 12 40 0v6q-20 10-40 0z" fill="#fb7185"/>';
const oMouth = '<ellipse cx="80" cy="110" rx="12" ry="15" fill="#1e1b4b"/>';
const sad = '<path d="M56 116q24-22 48 0" stroke="#1e1b4b" stroke-width="7" fill="none" stroke-linecap="round"/>';
const flat = '<path d="M60 108h40" stroke="#1e1b4b" stroke-width="7" stroke-linecap="round"/>';
const tear = '<path d="M112 84q8 14 0 22q-8-8 0-22z" fill="#38bdf8"/>';
const blush = '<ellipse cx="44" cy="92" rx="10" ry="6" fill="#fb7185" opacity=".6"/><ellipse cx="116" cy="92" rx="10" ry="6" fill="#fb7185" opacity=".6"/>';
const zzz = '<text x="118" y="40" font-family="Arial Black,Arial" font-weight="900" font-size="26" fill="#6366f1" stroke="#fff" stroke-width="3" paint-order="stroke">z</text><text x="134" y="22" font-family="Arial Black,Arial" font-weight="900" font-size="18" fill="#6366f1" stroke="#fff" stroke-width="3" paint-order="stroke">z</text>';
const thumbs = '<path d="M118 120h22v30h-22z" fill="#f59e0b" stroke="#fff" stroke-width="4"/><path d="M118 122l10-26q8-2 8 8l-2 14h14q8 2 6 10l-4 18q-2 6-8 6h-24z" fill="#fcd34d" stroke="#fff" stroke-width="4"/>';
const party = '<path d="M60 14l20-40 20 40z" transform="translate(0 24)" fill="#a855f7" stroke="#fff" stroke-width="5"/><circle cx="28" cy="40" r="5" fill="#f43f5e"/><circle cx="136" cy="48" r="5" fill="#22c55e"/><circle cx="20" cy="110" r="4" fill="#3b82f6"/>';

const word = (text, bg, fg = '#fff', rot = -6) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">
  <g transform="rotate(${rot} 100 60)">
    <rect x="12" y="22" width="176" height="76" rx="22" fill="${bg}" stroke="#fff" stroke-width="8"/>
    <text x="100" y="72" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="${text.length > 8 ? 24 : 34}" fill="${fg}">${text}</text>
  </g>
</svg>`;

const toUri = (svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;

export const stickerPacks = [
  {
    id: 'blobs', name: 'Blobs', items: {
      hi: face('#fde047', dotEyes, smile, blush),
      lol: face('#fde047', happyEyes, grin),
      love: face('#fda4af', heartEyes, smile),
      wow: face('#a5f3fc', dotEyes, oMouth),
      sad: face('#c4b5fd', dotEyes, sad, tear),
      meh: face('#d9f99d', sleepyEyes, flat),
      sleepy: face('#bfdbfe', sleepyEyes, oMouth.replace('rx="12" ry="15"', 'rx="7" ry="9"'), zzz),
      wink: face('#fed7aa', winkEyes, smile, blush),
      ok: face('#fde047', happyEyes, smile, thumbs),
      party: face('#f9a8d4', happyEyes, grin, party),
    },
  },
  {
    id: 'words', name: 'Words', items: {
      thanks: word('THANKS!', '#22c55e'),
      omw: word('On my way', '#3b82f6', '#fff', 4),
      lol: word('LOL', '#f59e0b', '#fff', -8),
      yes: word('YES!', '#10b981', '#fff', 5),
      nope: word('NOPE', '#ef4444'),
      gn: word('Good night', '#6366f1', '#fff', 3),
      gm: word('Good morning', '#f97316', '#fff', -3),
      miss: word('Miss you', '#ec4899'),
    },
  },
].map((p) => ({ ...p, items: Object.fromEntries(Object.entries(p.items).map(([k, v]) => [k, toUri(v)])) }));

export function stickerSrc(meta) {
  if (meta?.dataUrl) return meta.dataUrl; // custom sticker made from the sender's own image
  return stickerPacks.find((p) => p.id === meta?.pack)?.items[meta?.id] || null;
}

const CUSTOM_KEY = 'natter.customStickers';
export const customStickers = () => JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
// Shrink a photo into a small sticker image that travels inside the message.
export function stickerFromImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const size = 256;
      const scale = Math.min(size / img.width, size / img.height, 1);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/webp', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
export const addCustomSticker = (url) => localStorage.setItem(CUSTOM_KEY, JSON.stringify([url, ...customStickers().filter((u) => u !== url)].slice(0, 60)));

export const emojis = '😀 😂 🥹 😊 😍 🥰 😘 😎 🤔 😅 😭 😡 😴 🤯 🥳 👍 👎 👏 🙏 💪 👋 🤝 ❤️ 💔 🔥 ✨ 🎉 💯 ✅ ❌ 👀 🙌 🤣 😇 🤗 😬 🙄 😢 🤩 😋 🍕 ☕ 🎂 🌹 ⚽ 🎵 📞 🌙'.split(' ');
