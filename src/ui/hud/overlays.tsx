/** Toasts, the radio/phone overlay and tutorial prompts. */
import type { Toast } from '../../contracts/game';
import { useUi } from '../ctx';
import { inline } from '../md';
import { codexTarget } from '../screens/codex';
import { speaker } from '../speaker';

const TOAST_LABEL: Record<Toast['kind'], string> = {
  info: 'Notice',
  reward: 'Reward',
  tip: 'Tip',
  warn: 'Heads up',
  unlock: 'Unlocked',
  radio: 'Police radio',
  call: 'Incoming',
};

export function Toasts() {
  const { store, actions } = useUi();
  const toasts = store.toasts.value.slice(-3);
  const dev = store.inputKind.value;
  const bindings = store.settings.value.bindings;
  return (
    <div class="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} class={`toast ${t.kind}`}>
          <p class="toast-kind">{t.who ? speaker(t.who, store.save.value).name : TOAST_LABEL[t.kind]}</p>
          <p class="toast-title">{t.who && t.title === speaker(t.who, store.save.value).name ? null : t.title}</p>
          {t.body && <p class="toast-body">{inline(t.body, dev, bindings)}</p>}
          {t.codex && (
            <button
              type="button"
              class="toast-more"
              onClick={() => {
                codexTarget.value = t.codex!;
                actions.go('codex');
              }}
            >
              Read more
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

const BARS = Array.from({ length: 22 }, (_, i) => i);

export function Call() {
  const { store, actions } = useUi();
  const c = store.call.value;
  if (!c) return null;
  const who = speaker(c.line.who, store.save.value);
  const text = c.kind === 'text';
  return (
    <button
      type="button"
      class={`call ${c.kind}`}
      style={{ '--who': who.color }}
      onClick={actions.advanceDialogue}
      aria-label={`${who.name}: ${c.line.text}. Tap to continue.`}
    >
      <span class="call-head">
        <b>{who.name}</b>
        <small>{text ? 'Text message' : c.kind === 'radio' ? 'Radio' : 'On the phone'}</small>
        {!text && (
          <span class="wave" aria-hidden="true">
            {BARS.map((i) => (
              <i
                key={i}
                style={{ animationDelay: `${((i * 137) % 900) / -1000}s`, height: `${35 + ((i * 53) % 65)}%` }}
              />
            ))}
          </span>
        )}
      </span>
      {(text || store.settings.value.subtitles) && (
        <span class="call-line" key={c.line.id}>
          {c.line.text}
        </span>
      )}
    </button>
  );
}

const AUTO_GAS_LESSON = 'Your car speeds up by itself. Press **BRAKE** to slow down.';

export function Tutorial() {
  const { store } = useUi();
  const t = store.tutorial.value;
  const dev = store.inputKind.value;
  if (!t) return null;
  let text = dev === 'touch' ? t.touchText : dev === 'gamepad' ? t.padText : t.text;
  // With auto-throttle there is no gas button to hold.
  if (dev === 'touch' && t.goal === 'throttle' && store.settings.value.autoThrottle) text = AUTO_GAS_LESSON;
  return (
    <div class="tutorial" key={t.id} role="status">
      <p class="eyebrow">Lesson</p>
      <p>{inline(text, dev, store.settings.value.bindings)}</p>
    </div>
  );
}
