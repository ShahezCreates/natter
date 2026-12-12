import { APP_NAME, nameParts } from './brand.js';

// The app name in mono, with the extension tinted and a blinking caret.
export default function Wordmark({ as: Tag = 'span', caret = true, className = '' }) {
  const [word, ext] = nameParts();
  return (
    <Tag className={`wordmark ${className}`} aria-label={APP_NAME}>
      <span aria-hidden="true">{word}<em>{ext}</em>{caret && <i className="caret" />}</span>
    </Tag>
  );
}
