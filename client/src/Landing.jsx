import { useEffect, useRef, useState } from 'react';
import { APP_NAME } from './brand.js';
import Wordmark from './Wordmark.jsx';

const ANDROID_URL = 'https://github.com/ShahezCreates/natter/releases/tag/android-latest';

const STEPS = [
  {
    tag: '01', title: 'Just your number.', text: 'No passwords. No codes. Type your Indian mobile number and you are chatting in seconds.',
    screen: 'login',
  },
  {
    tag: '02', title: 'Chats live on your phone.', text: 'Every message, photo and file is saved only on your device. Our server passes them along and forgets them.',
    screen: 'privacy',
  },
  {
    tag: '03', title: 'Say it your way.', text: 'Stickers, voice notes, photos, videos and any file. Reply, react and delete for everyone.',
    screen: 'chat',
  },
  {
    tag: '04', title: 'Calls that never say busy.', text: 'HD voice and video. On another call? Your friend still hears it ring, and you choose to hold, swap or decline.',
    screen: 'call',
  },
];

function PhoneScreen({ screen }) {
  return (
    <div className="mock-screens">
      <div className={`mock mock-login ${screen === 'login' ? 'on' : ''}`}>
        <img src="/icon.svg" alt="" width="54" />
        <Wordmark as="b" />
        <div className="mock-input"><span>🇮🇳 +91</span> 98765 43210<i className="caret" /></div>
        <div className="mock-btn">Continue</div>
      </div>
      <div className={`mock mock-privacy ${screen === 'privacy' ? 'on' : ''}`}>
        <div className="vault">🔒</div>
        <div className="flow"><span>📱</span><i /><span>☁️</span><i /><span>📱</span></div>
        <small>Saved on your phone only</small>
      </div>
      <div className={`mock mock-chat ${screen === 'chat' ? 'on' : ''}`}>
        <div className="mb theirs">Coming tonight? 🎉</div>
        <div className="mb mine">Obviously!! 🙌</div>
        <div className="mb theirs voice">▶ ▂▃▅▇▅▃▂▃▅ 0:07</div>
        <div className="mb sticker">🥳</div>
        <div className="mb mine">Sending the photos now 📸</div>
      </div>
      <div className={`mock mock-call ${screen === 'call' ? 'on' : ''}`}>
        <div className="ring"><span>A</span></div>
        <b>Aisha</b>
        <small>HD · 02:14</small>
        <div className="mock-waiting">Rahul is calling · <em>Hold &amp; answer</em></div>
      </div>
    </div>
  );
}

export default function Landing() {
  const [active, setActive] = useState(0);
  const stepRefs = useRef([]);

  useEffect(() => {
    document.title = `${APP_NAME} · chat and call, privately`;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number(e.target.dataset.i));
    }, { rootMargin: '-45% 0px -45% 0px' });
    stepRefs.current.forEach((el) => el && io.observe(el));
    // Scroll progress for browsers without scroll-driven animations.
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      document.documentElement.style.setProperty('--progress', max > 0 ? scrollY / max : 0);
      document.documentElement.style.setProperty('--sy', scrollY);
    };
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => { io.disconnect(); removeEventListener('scroll', onScroll); };
  }, []);

  return (
    <div className="landing">
      <div className="progress" />
      <nav className="lnav">
        <a href="/" className="brand"><img src="/icon.svg" alt="" width="32" /> <Wordmark caret={false} /></a>
        <a className="cta small" href="/app">Open {APP_NAME}</a>
      </nav>

      <header className="hero">
        <div className="blobs" aria-hidden="true"><i /><i /><i /></div>
        <p className="eyebrow"><span className="led" /> made in India 🇮🇳 · v1 is live</p>
        <h1>Talk like you're<br /><span className="grad">in the same room.</span></h1>
        <p className="lead">Chats, stickers, voice notes and HD calls. Your messages live on your phone, not on our servers.</p>
        <div className="hero-cta">
          <a className="cta" href="/app">Start chatting free</a>
          <a className="ghost" href={ANDROID_URL}>Get the Android app</a>
        </div>
        <div className="scroll-hint">Scroll to see how ↓</div>
        <div className="floaters" aria-hidden="true">
          <span style={{ '--d': '0s', '--x': '-38vw' }}>💬</span>
          <span style={{ '--d': '1.2s', '--x': '34vw' }}>📞</span>
          <span style={{ '--d': '2.1s', '--x': '-30vw' }}>🎉</span>
          <span style={{ '--d': '.6s', '--x': '38vw' }}>📸</span>
          <span style={{ '--d': '1.8s', '--x': '22vw' }}>❤️</span>
        </div>
      </header>

      <section className="story-scroll">
        <div className="sticky-phone">
          <div className="phone"><div className="notch" /><PhoneScreen screen={STEPS[active].screen} /></div>
          <div className="dots">{STEPS.map((s, i) => <i key={s.tag} className={i === active ? 'on' : ''} />)}</div>
        </div>
        <div className="steps">
          {STEPS.map((s, i) => (
            <article key={s.tag} ref={(el) => (stepRefs.current[i] = el)} data-i={i} className={`step ${i === active ? 'on' : ''}`}>
              <span className="tag">{s.tag}</span>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="features">
        <h2 className="reveal">Everything you need. <span className="grad">Nothing you don't.</span></h2>
        <div className="grid-cards">
          {[
            ['💬', 'Instant chat', 'Sent, delivered and read ticks, typing and online status.'],
            ['🎤', 'Voice notes', 'Tap the mic, talk, send. Skip ahead while listening.'],
            ['😺', 'Stickers', 'Fun packs built in, or turn any photo into a sticker.'],
            ['📎', 'Any file', 'Photos, videos, PDFs, up to 50 MB each.'],
            ['🎥', 'HD video calls', 'Clear picture and sound that adapts to your network.'],
            ['⏸️', 'Call waiting', 'Hold, swap or decline. Callers never hear busy.'],
          ].map(([e, t, d], i) => (
            <div className="fcard reveal" key={t} style={{ '--i': i }}>
              <span>{e}</span><b>{t}</b><p>{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="final reveal">
        <h2>Ready to ping?</h2>
        <p>Free. No sign-up forms. Just your number.</p>
        <div className="hero-cta">
          <a className="cta" href="/app">Open {APP_NAME}</a>
          <a className="ghost" href={ANDROID_URL}>Android app</a>
        </div>
      </section>
      <footer className="lfoot">{APP_NAME} · chats stay on your device · <code>exit 0</code></footer>
    </div>
  );
}
