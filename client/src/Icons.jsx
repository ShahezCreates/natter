const I = ({ d, size = 22, fill }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
export const Phone = (p) => <I {...p} d={<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" />} />;
export const Video = (p) => <I {...p} d={<><path d="m22 8-6 4 6 4V8z" /><rect x="2" y="6" width="14" height="12" rx="2" /></>} />;
export const VideoOff = (p) => <I {...p} d={<><path d="M16 16v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5 0h3a2 2 0 0 1 2 2v3.3l1 1L22 7v10" /><path d="m2 2 20 20" /></>} />;
export const Mic = (p) => <I {...p} d={<><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4" /></>} />;
export const MicOff = (p) => <I {...p} d={<><path d="m2 2 20 20M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.6" /><path d="M17 16.9A7 7 0 0 1 5 11v-1m14 0v1c0 .8-.1 1.5-.4 2.2M12 18v4" /></>} />;
export const Hangup = (p) => <I {...p} d={<path d="M10.7 13.3a16 16 0 0 0 3.4 2.6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8M22 2 2 22" />} />;
export const Flip = (p) => <I {...p} d={<><path d="M20 7h-3l-2-3H9L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z" /><path d="M9 13a3 3 0 0 1 5-2.2M15 13a3 3 0 0 1-5 2.2M14 9v2h-2M10 17v-2h2" /></>} />;
export const Pause = (p) => <I {...p} d={<><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></>} />;
export const Swap = (p) => <I {...p} d={<path d="M7 16V4m0 0L3 8m4-4 4 4M17 8v12m0 0 4-4m-4 4-4-4" />} />;
export const Send = (p) => <I {...p} d={<path d="m22 2-7 20-4-9-9-4 20-7z" />} />;
export const Clip = (p) => <I {...p} d={<path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />} />;
export const Smile = (p) => <I {...p} d={<><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" /></>} />;
export const Back = (p) => <I {...p} d={<path d="m15 18-6-6 6-6" />} />;
export const Plus = (p) => <I {...p} d={<path d="M12 5v14M5 12h14" />} />;
export const Download = (p) => <I {...p} d={<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />} />;
export const FileIcon = (p) => <I {...p} d={<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></>} />;
export const Logout = (p) => <I {...p} d={<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />} />;
export const Check = ({ double, read }) => (
  <svg width="18" height="12" viewBox="0 0 18 12" className={read ? 'tick read' : 'tick'} aria-label={read ? 'Read' : double ? 'Delivered' : 'Sent'}>
    <path d="M1 6.5 4.5 10 11 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    {double && <path d="M7 6.5 10.5 10 17 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
  </svg>
);
export const Trash = (p) => <I {...p} d={<path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />} />;
export const Reply = (p) => <I {...p} d={<path d="M9 17 4 12l5-5M20 18v-2a4 4 0 0 0-4-4H4" />} />;
export const Copy = (p) => <I {...p} d={<><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>} />;
export const Close = (p) => <I {...p} d={<path d="M18 6 6 18M6 6l12 12" />} />;
export const Camera = (p) => <I {...p} d={<><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></>} />;
export const Shield = (p) => <I {...p} d={<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></>} />;
export const Star = ({ filled, ...p }) => <I {...p} fill={filled} d={<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" />} />;
export const Forward = (p) => <I {...p} d={<path d="m15 17 5-5-5-5M4 18v-2a4 4 0 0 1 4-4h12" />} />;
export const Search = (p) => <I {...p} d={<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>} />;
export const Pencil = (p) => <I {...p} d={<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />} />;
export const Chats = (p) => <I {...p} d={<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z" />} />;
export const User = (p) => <I {...p} d={<><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></>} />;
export const CallIn = (p) => <I {...p} d={<path d="M17 7 7 17M16 17H7V8" />} />;
export const CallOut = (p) => <I {...p} d={<path d="M7 17 17 7M8 7h9v9" />} />;
export const Moon = (p) => <I {...p} d={<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />} />;
export const Image = (p) => <I {...p} d={<><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-5-5L5 21" /></>} />;
export const Info = (p) => <I {...p} d={<><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></>} />;
