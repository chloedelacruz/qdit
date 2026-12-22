/** At most one refresh this often, however many times the tab is picked up. */
export const REFRESH_EVERY_MS = 30_000;

/**
 * Whether coming back to the tab may re-render the page (QDIT-103).
 *
 * Never while something is open or being typed in: a wallet popup closing
 * gives the tab its focus back, and a refresh at that moment can remove the
 * dialog that is waiting for the signature.
 */
export function shouldRefresh(input: {
  visible: boolean;
  overlayOpen: boolean;
  fieldFocused: boolean;
  sinceLastMs: number;
}): boolean {
  return (
    input.visible &&
    !input.overlayOpen &&
    !input.fieldFocused &&
    input.sinceLastMs >= REFRESH_EVERY_MS
  );
}
