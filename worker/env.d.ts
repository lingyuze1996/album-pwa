// Augment Cloudflare.Env with Worker secrets that may not be present in local .dev.vars
// when `wrangler types` runs.
declare namespace Cloudflare {
  interface Env {
    BOOTSTRAP_ADMIN_KEY?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GOOGLE_REFRESH_TOKEN?: string;
  }
}
