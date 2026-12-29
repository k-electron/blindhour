/** Tiny markdown: paragraphs, **bold**, "- " lists and [[key:action]] shown as the live binding. */
import type { ComponentChildren, JSX } from 'preact';
import { ACTIONS, type Action, type Device } from './bindings';
import { KeyGlyph } from './glyph';

export function inline(text: string, dev: Device, bindings: Record<string, string[]>): ComponentChildren[] {
  return text.split(/(\*\*[^*]+\*\*|\[\[key:[a-z]+\]\])/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    const key = /^\[\[key:([a-z]+)\]\]$/.exec(part)?.[1];
    if (!key) return part;
    // "steer" covers both directions.
    if (key === 'steer') {
      return (
        <span key={i} class="glyph-pair">
          <KeyGlyph action="left" dev={dev} bindings={bindings} />
          <KeyGlyph action="right" dev={dev} bindings={bindings} />
        </span>
      );
    }
    return (ACTIONS as string[]).includes(key) ? (
      <KeyGlyph key={i} action={key as Action} dev={dev} bindings={bindings} />
    ) : (
      key
    );
  });
}

export function Markdown({ text, dev, bindings }: { text: string; dev: Device; bindings: Record<string, string[]> }) {
  const blocks: JSX.Element[] = [];
  let list: string[] = [];
  const flush = (): void => {
    if (!list.length) return;
    blocks.push(
      <ul key={blocks.length}>
        {list.map((l, i) => (
          <li key={i}>{inline(l, dev, bindings)}</li>
        ))}
      </ul>,
    );
    list = [];
  };
  for (const chunk of text.split('\n')) {
    const line = chunk.trim();
    if (line.startsWith('- ')) list.push(line.slice(2));
    else {
      flush();
      if (line) blocks.push(<p key={blocks.length}>{inline(line, dev, bindings)}</p>);
    }
  }
  flush();
  return <>{blocks}</>;
}
