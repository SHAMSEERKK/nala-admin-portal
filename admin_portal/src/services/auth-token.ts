/**
 * The access token lives only in this module's memory. It is never written to
 * localStorage/sessionStorage; a page reload restores it via the HttpOnly refresh cookie.
 */
let accessToken: string | null = null;

export const accessTokenStore = {
  get: (): string | null => accessToken,
  set: (token: string): void => {
    accessToken = token;
  },
  clear: (): void => {
    accessToken = null;
  },
};
