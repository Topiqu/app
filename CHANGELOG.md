# Changelog

User-visible changes are recorded here from this point forward. Earlier history is available in
the [commit log](https://github.com/Topiqu/app/commits/main).

## Unreleased

### Added

- Extra team seats on Starter, Pro and Premium at $20/month ($192/year) each, on top of the seats the plan includes, bought from billing settings once the subscription is active.
- Blogs on a free Topiqu subdomain stay out of search engines (`noindex, nofollow`, empty sitemap, no IndexNow, no `llms.txt`) until they are 30 days old and have 3 published articles, unless they are paid for. A trial does not count; custom domains are unaffected.
- Operators can mark a blog as trusted (indexed at once) or suspend it, which takes the public blog down, for spam or phishing.
- Articles sent to WordPress (Topiqu Sync 1.1.0) and Shopify keep their structure: videos play, callouts, pros and cons, aligned images, tables, product cards and calls to action keep their look, and polls and quizzes show their question with a link to answer on the blog. The answer summary, key takeaways, FAQ, sources and the cover image credit travel with the article. On WordPress, links between imported articles open the WordPress posts.
- API article bodies in the format a site needs: `format=html` works on any website as is (styled blocks, polls and quizzes with a link to answer on the blog, absolute links, current product prices), `format=markdown` gives the same as Markdown, and `format=wordpress` is what Topiqu Sync stores. `GET /api/v1/articles/:id` and both `/api/external/articles` routes accept it.
- The v1 article detail and both `/api/external/articles` routes include `answer`, `keyTakeaways`, `faq`, `contentUpdatedAt` and a `revision` hash that changes only when the delivered article does; the v1 list adds `contentUpdatedAt`.
- GNU AGPL v3 license, contributor and security policies, code ownership and contribution templates.
- Payment or saved-card checks for custom domains; Topiqu subdomain changes stay free on all plans.
- Per-blog team limits of 1 / 2 / 3 for Basic / Pro / Premium, including the owner, with reserved invitation seats and recoverable access after plan changes. Blog count is unlimited. Managed CUSTOM starts at $199/month for three members; existing individually contracted plans retain their terms.
- Scoped API keys: up to 10 named keys per blog with `READ`, `WRITE`, `PUBLISH` and `GENERATE` scopes, last use and revocation in settings. A key never exceeds the permissions of the member who created it.
- API writes: `POST /api/v1/articles` and `PATCH /api/v1/articles/:id`, drafts through `GET /api/v1/articles/:id` for `WRITE` keys, and `Idempotency-Key` replays for 24 hours.
- API article generation: `POST /api/v1/articles/generate` queues a requested topic as a draft and `GET /api/v1/generations/:id` reports its status.
- `generation.succeeded` and `generation.failed` webhooks.
- Machine-readable account export in the profile: a JSON file with account data, content, activity and, for blog owners, their blogs' articles, media and Knowledge.
- Account deletion in the profile: confirmed with the email, password, two-factor code and the domain of each owned blog, restorable for 30 days and then anonymised. Owned blogs close with the account, and their subscriptions end with the paid period.

### Changed

- Buying team seats keeps the blog's plan instead of moving it to Custom. Custom is now arranged with us and is no longer offered when creating a blog; existing Custom subscriptions keep working.
- API keys are stored only as hashes and shown once. Existing keys keep working with read-only access, and each key is limited to 120 requests per minute.

### Fixed

- Profile and article PDF exports work again in production.
- WordPress sync no longer rewrites every article that has been read since the last run.
- Exports to WordPress and Shopify hide AI labels when AI disclosure is turned off, show current product prices, drop sold-out products, and keep links to sections within the article working.
- Settings changes invalidate dependent topic plan, content action, statistics and domain caches.
- Publication metadata follows saved settings without a full page reload.
- Branding preview stops at the end of typography settings.
- AI visibility actions align with their prompt header, including expanded rows.
- Disposable inbox checks cover registration, OAuth and subdomains of known disposable providers.
- Paused Stripe subscriptions lose paid entitlements and can recover when resumed.
- Plan revocation restores a free Topiqu address in the same transaction, cancels pending custom activation and queues provider cleanup for minute retries. Retired host mappings cannot survive through a shared cache entry.
- Adopted provider resources keep their identifiers and request administrator review rather than reporting a completed cleanup.
