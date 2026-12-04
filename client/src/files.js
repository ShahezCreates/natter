import { useEffect, useState } from 'react';
import { getFileBlob } from './store.js';

// Object URL for a file saved on this device (photos, videos, voice notes).
export function useLocalFile(fileId, version) {
  const [state, setState] = useState({ url: null, missing: false });
  useEffect(() => {
    let url = null;
    let alive = true;
    if (!fileId) return undefined;
    getFileBlob(fileId).then((blob) => {
      if (!alive) return;
      if (!blob) return setState({ url: null, missing: true });
      url = URL.createObjectURL(blob);
      setState({ url, missing: false });
    });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [fileId, version]);
  return state;
}
