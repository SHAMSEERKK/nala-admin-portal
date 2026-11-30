import "axios";

declare module "axios" {
  interface AxiosRequestConfig {
    /** Do not try to refresh the access token when this request returns 401. */
    skipAuthRefresh?: boolean;
    /** Internal: request has already been retried after a token refresh. */
    _authRetried?: boolean;
    /** Internal: request has already been retried after a CSRF token reset. */
    _csrfRetried?: boolean;
  }
}
