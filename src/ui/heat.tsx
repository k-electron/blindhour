/** Five heat pips: police shields, filled from the left. */
export function HeatPips({ level, class: cls }: { level: number; class?: string }) {
  return (
    <span class={`heat-pips${cls ? ` ${cls}` : ''}`} data-level={level} role="img" aria-label={`Heat ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} viewBox="0 0 20 24" class={i <= level ? 'on' : ''} aria-hidden="true">
          <path d="M10 1L19 5L17.5 16L10 23L2.5 16L1 5Z" />
        </svg>
      ))}
    </span>
  );
}
