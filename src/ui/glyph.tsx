/** Key caps and controller buttons for whatever the player is holding. */
import type { JSX } from 'preact';
import { type Action, bindingCode, bindingLabel, codeName, type Device, padStyle } from './bindings';
import { useUi } from './ctx';

const PS_SHAPES: Record<string, JSX.Element> = {
  Pad0: <path d="M7 7L17 17M17 7L7 17" />,
  Pad1: <circle cx="12" cy="12" r="6" />,
  Pad2: <path d="M7 7H17V17H7Z" />,
  Pad3: <path d="M12 6L18 16H6Z" />,
};

export function CodeGlyph({ code }: { code: string }) {
  const name = codeName(code);
  if (/^Pad[0-3]$/.test(code)) {
    return (
      <span class={`glyph glyph-face f${code.slice(3)}`}>
        {padStyle.value === 'ps' ? (
          <svg viewBox="0 0 24 24" aria-label={name} role="img">
            {PS_SHAPES[code]}
          </svg>
        ) : (
          name
        )}
      </span>
    );
  }
  return <span class={code.startsWith('Pad') || code.startsWith('Axis') ? 'glyph glyph-pad' : 'glyph'}>{name}</span>;
}

/** The control for an action on the given device; touch names the on-screen button. */
export function KeyGlyph({
  action,
  dev,
  bindings,
}: {
  action: Action;
  dev: Device;
  bindings: Record<string, string[]>;
}) {
  const auto = useUi().store.settings.value.autoThrottle && action === 'throttle';
  if (dev === 'touch')
    return <span class="glyph glyph-touch">{auto ? 'AUTOMATIC' : bindingLabel(bindings, action, dev)}</span>;
  const code = bindingCode(bindings, action, dev);
  if (!code) return <span class="glyph">Not set</span>;
  return <CodeGlyph code={code} />;
}
