/** Holds Chrome's install offer so the title screen can show its own "Install" button. */
import { signal } from '@preact/signals';

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

export const installOffer = signal<InstallPrompt | null>(null);

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installOffer.value = e as InstallPrompt;
  });
  window.addEventListener('appinstalled', () => {
    installOffer.value = null;
  });
}

/** An offer can be used once; Chrome sends a new one if the player says no and it still applies. */
export function install(): void {
  const offer = installOffer.value;
  installOffer.value = null;
  void offer?.prompt();
}
