# R04 private deployment rehearsal

Local preview only. No public publish.

- Production build succeeded.
- Preview headers configured for CSP, Permissions-Policy, nosniff, Referrer-Policy, COOP.
- Service worker caches shell; HTML is network-first so a new build can boot.
- Update gate defers while voices or recording are active. Rollback unit test restores last-good A.
- Existing take remained in IndexedDB after reload.
- Yamaha manuals and `private/` stay out of the public allowlist.

Publication did not occur.
