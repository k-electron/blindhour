/** On-screen driving controls. game/input reads them by their data attributes. */
import { useUi } from '../ctx';

const Arrow = ({ flip }: { flip?: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M15 4L6 12l9 8" />
  </svg>
);

export function TouchControls() {
  const { store } = useUi();
  const s = store.settings.value;
  return (
    <div class="touch" style={{ '--ts': s.touchScale }}>
      <div class="tc-left">
        {s.touchSteer === 'buttons' && (
          <>
            {/* biome-ignore lint/a11y/useSemanticElements: pads are read by pointer in game/input, not clicked */}
            <div class="pad steer" data-touch="left" role="button" tabIndex={-1} aria-label="Steer left">
              <Arrow />
            </div>
            {/* biome-ignore lint/a11y/useSemanticElements: as above */}
            <div class="pad steer" data-touch="right" role="button" tabIndex={-1} aria-label="Steer right">
              <Arrow flip />
            </div>
          </>
        )}
        {s.touchSteer === 'slider' && (
          <div
            class="pad slide"
            data-touch="slider"
            role="slider"
            tabIndex={-1}
            aria-label="Steering"
            aria-valuenow={0}
          >
            <Arrow />
            <i />
            <Arrow flip />
          </div>
        )}
        {s.touchSteer === 'tilt' && <p class="tilt-hint">Tilt to steer</p>}
      </div>
      <div class="tc-right">
        <div class="pad nitro" data-touch="nitro">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M13 2L5 14h5l-1 8 9-13h-5z" />
          </svg>
          <span>Nitro</span>
        </div>
        <div class="pad hbrake" data-touch="handbrake">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 20c0-8 9-7 9-14M10 20c0-6 9-6 9-12M9 7l5-4 4 4" />
          </svg>
          <span>Drift</span>
        </div>
        <div class="pad brake" data-touch="brake">
          <span>Brake</span>
        </div>
        {!s.autoThrottle && (
          <div class="pad gas" data-touch="throttle">
            <span>Gas</span>
          </div>
        )}
      </div>
    </div>
  );
}
