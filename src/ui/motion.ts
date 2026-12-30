/** Movements that start from code. The ones in CSS are in `tokens.css`. */

/** Whether nothing should move. */
export const still = matchMedia('(prefers-reduced-motion: reduce)');

/** From somewhere to its place: at full speed at once, and a short stop. */
export function dart(node: Element, from: string, duration = 130, delay = 0, opacity = 0) {
  if (!still.matches) return node.animate([{ transform: from, opacity }, { transform: 'none', opacity: 1 }], { duration, delay, easing: 'cubic-bezier(0.1, 0.9, 0.2, 1)', fill: 'backwards' });
}
export const ASIDE = 'translateX(40px)';
