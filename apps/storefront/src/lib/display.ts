/**
 * Whether to skip a scripted animation (a smooth scroll): the reader asked for
 * reduced motion here or in the system settings. CSS cannot stop a scroll a
 * script asks to be smooth. Browser only.
 */
export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.getAttribute('data-motion') === 'reduce' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
