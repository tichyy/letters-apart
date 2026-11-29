/**
 * A passphrase as the sign-in shows it: one star per character, with the selection
 * moved onto the stars. Characters outside the basic plane are two UTF-16 units in
 * the field but one star on screen.
 */
export function masked(value: string, start: number, end: number): { text: string; start: number; end: number } {
  const stars = (text: string) => [...text].length;
  return { text: '*'.repeat(stars(value)), start: stars(value.slice(0, start)), end: stars(value.slice(0, end)) };
}
