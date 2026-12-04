export function previewOf(m) {
  switch (m.type) {
    case 'text': return m.body.slice(0, 200);
    case 'sticker': return 'Sticker';
    case 'image': return '📷 Photo';
    case 'video': return '🎬 Video';
    case 'audio': return '🎵 Audio';
    case 'voice': return '🎤 Voice message';
    case 'file': return `📄 ${m.meta?.name || 'File'}`;
    default: return 'New message';
  }
}
