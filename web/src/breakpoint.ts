import { MOBILE_BREAKPOINT } from '../../src/api/layout.ts';

/** The one phone breakpoint, for code that must agree with the `max-width: 760px` rules of styles.css. */
export const PHONE_QUERY = `(max-width: ${MOBILE_BREAKPOINT}px)`;

export const isPhone = (): boolean => window.matchMedia(PHONE_QUERY).matches;
