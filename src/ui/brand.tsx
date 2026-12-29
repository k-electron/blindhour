/** The mark: a closed eye whose lashes are a road running to the vanishing point. The wordmark is drawn, not typed. */

export function Mark({ class: cls }: { class?: string }) {
  return (
    <svg
      class={`mark${cls && cls !== 'mark' ? ` ${cls}` : ''}`}
      viewBox="0 0 120 84"
      role="img"
      aria-label="Blindhour emblem"
    >
      {MARK.map((p) => (
        <path key={p.d} class={p.part} d={p.d} fill-rule="evenodd" />
      ))}
    </svg>
  );
}

/** Lid, two outer lashes, and the middle lash: a road with its centre line cut out. */
const MARK = [
  { part: 'mark-lid', d: 'M2 12Q60 68 118 12Q60 92 2 12Z' },
  { part: 'mark-road', d: 'M23 40L30 45L19 62L12 57Z' },
  { part: 'mark-road', d: 'M97 40L90 45L101 62L108 57Z' },
  {
    part: 'mark-road',
    d: 'M58.8 55H61.2L88 84H32Z M59.5 59.5L59.3 62.5H60.7L60.5 59.5Z M59 66L58.5 71.5H61.5L61 66Z M57.9 75.5L56.8 84H63.2L62.1 75.5Z',
  },
];

// 100 units tall, heavy condensed, chamfered corners.
const GLYPHS: Record<string, { w: number; d: string }> = {
  B: { w: 46, d: 'M0 0H35L45 10V40L38 49L46 58V90L36 100H0Z M15 15V42H30V15Z M15 57V85H31V57Z' },
  L: { w: 40, d: 'M0 0H15V85H40V100H0Z' },
  I: { w: 15, d: 'M0 0H15V100H0Z' },
  N: { w: 46, d: 'M0 0H16L31 52V0H46V100H30L15 48V100H0Z' },
  D: { w: 46, d: 'M0 0H34L46 12V88L34 100H0Z M15 15V85H31V15Z' },
  H: { w: 46, d: 'M0 0H15V42H31V0H46V100H31V57H15V100H0Z' },
  O: { w: 46, d: 'M12 0H34L46 12V88L34 100H12L0 88V12Z M15 15V85H31V15Z' },
  U: { w: 46, d: 'M0 0H15V85H31V0H46V88L34 100H12L0 88Z' },
  R: { w: 47, d: 'M0 0H35L45 10V46L36 55L47 100H31L22 58H15V100H0Z M15 15V43H30V15Z' },
};
const WORD = 'BLINDHOUR';
const GAP = 9;

/** Optical spacing: the L leaves a hole of its own. */
const KERN: Record<string, number> = { L: -6 };

const layout = (() => {
  let x = 0;
  const letters: Array<{ x: number; d: string; key: string }> = [];
  for (let i = 0; i < WORD.length; i++) {
    const g = GLYPHS[WORD[i]!]!;
    letters.push({ x, d: g.d, key: `${i}${WORD[i]}` });
    x += g.w + GAP + (KERN[WORD[i]!] ?? 0);
  }
  return { letters, width: x - GAP };
})();

export function Wordmark({ class: cls }: { class?: string }) {
  const w = layout.width + 24;
  return (
    <svg class={cls} viewBox={`-30 0 ${w + 30} 100`} role="img" aria-label="Blindhour">
      <defs>
        {/* the lid: one slit through every letter */}
        <mask id="bh-slit" maskUnits="userSpaceOnUse" x="-40" y="-5" width={w + 60} height="110">
          <rect x="-40" y="-5" width={w + 60} height="110" fill="#fff" />
          <rect x="-40" y="67" width={w + 60} height="5" fill="#000" />
        </mask>
      </defs>
      <g mask="url(#bh-slit)">
        <g transform="translate(22 0) skewX(-12)">
          {layout.letters.map((l, i) => (
            <path
              key={l.key}
              class={i < 5 ? 'word-a' : 'word-b'}
              d={l.d}
              transform={`translate(${l.x} 0)`}
              fill-rule="evenodd"
            />
          ))}
        </g>
      </g>
      <rect class="word-line" x="-30" y="68.5" width="42" height="2" />
    </svg>
  );
}
