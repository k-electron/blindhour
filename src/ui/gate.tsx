/** The game needs a window wider than it is tall. Otherwise: pause, and say how to fix it. */
import { useEffect } from 'preact/hooks';
import { Mark } from './brand';
import { useUi } from './ctx';

const narrow = (): boolean => window.innerWidth <= window.innerHeight;

export function Gate() {
  const { store } = useUi();
  useEffect(() => {
    const check = (): void => {
      store.gate.value = narrow();
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);
  if (!store.gate.value) return null;
  const touch = store.inputKind.value === 'touch' || matchMedia('(pointer: coarse)').matches;
  return (
    <div class="gate" data-orientation-gate="" data-scope="" role="alertdialog" aria-labelledby="gate-title">
      <Mark class="mark" />
      {touch ? (
        <div class="gate-art phone" aria-hidden="true">
          <div class="device">
            <i />
          </div>
        </div>
      ) : (
        <div class="gate-art window" aria-hidden="true">
          <div class="device">
            <i />
          </div>
        </div>
      )}
      <h1 id="gate-title">{touch ? 'Turn your phone sideways' : 'Stretch the window wider'}</h1>
      <p>
        {touch
          ? 'Blindhour is played in landscape. The game is paused until you rotate.'
          : 'Blindhour needs a window wider than it is tall. The game is paused until then.'}
      </p>
    </div>
  );
}
