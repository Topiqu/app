=== Topiqu Sync ===
Contributors: topiqu2
Tags: content sync, articles, publishing, import, headless
Requires at least: 6.5
Tested up to: 7.1
Requires PHP: 8.0
Stable tag: 1.2.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Synchronize published Topiqu articles into native WordPress posts.

== Description ==

Topiqu Sync connects a WordPress site to the Topiqu content service. It imports published source-language articles as native WordPress posts, including their titles, slugs, excerpts, HTML content, publication dates, tags, metadata, and featured images.

Topiqu blocks arrive as markup any theme can show: callouts, pros and cons, aligned images, tables, product cards and calls to action keep their look through a small stylesheet the plugin loads on imported posts; YouTube videos use WordPress embeds; polls and quizzes show their question with a link to answer on the Topiqu blog. The answer summary, key takeaways, FAQ, sources and the cover image credit are part of the post. A link to another imported article points to its WordPress post.

The plugin identifies posts by their verified publication and stable Topiqu article ID. It supports manual synchronization and scheduled synchronization through WP-Cron. Switching publications never reconciles posts imported from an earlier source.

Three update policies are available:

* **Safe update** preserves a post when its title, slug, excerpt, or content was edited in WordPress.
* **Overwrite** treats Topiqu as the source of truth.
* **New posts only** never updates an existing imported post.

After a complete error-free scan, imported posts no longer published by Topiqu can be moved to draft. The plugin never deletes posts or media.

An active Topiqu account, a Topiqu site, and its API key are required. Topiqu is a hosted software service and is not included with this plugin.

== External services ==

This plugin connects to the Topiqu server URL entered by the site administrator. The connection is required to test credentials and retrieve site metadata, articles, tags, and referenced featured images. Requests are made only after an administrator saves a Topiqu URL and API key or starts a synchronization.

The plugin sends the configured API key in the `x-api-key` request header. It also sends the plugin name and version as the HTTP User-Agent. It does not send WordPress users, visitor activity, post edits, analytics, or the WordPress site URL to Topiqu.

Imported article data and downloaded images are stored in the WordPress database and Media Library. Images inside article bodies, product images and links to polls and quizzes keep pointing to the Topiqu publication, so readers' browsers load those images from the Topiqu CDN, and following such a link opens the Topiqu blog. With **Product cards > Show the current price and availability** turned on (off by default), a reader's browser also asks the Topiqu publication for the current name, price, image and link of the products on the page, and reports a click on a product card with the article and product ID. These requests carry the reader's IP address and browser details, as any web request does; no cookie is set and no visitor identifier is stored. Please review the Topiqu [privacy policy](https://topiqu.com/en/privacy-policy) and [terms of service](https://topiqu.com/en/terms-of-service) before connecting a site.

== Installation ==

1. Install and activate Topiqu Sync.
2. Open **Settings > Topiqu Sync**.
3. Enter the final HTTPS URL of the Topiqu service (without redirects) and the API key from the Topiqu site's integration settings.
4. Select the WordPress author, synchronization interval, update policy, and missing-article behavior.
5. Save the settings, use **Test connection**, then confirm the publication under **Publication identity**.
6. If upgrading with unassociated legacy imports, either explicitly associate them after checking their source or preserve them as separate historical posts. Adoption processes up to 500 posts per confirmation; repeat it until complete. Conflicting identities are preserved for review.
7. Run **Synchronize now** and review the imported posts under **Posts**.

Install the matching Topiqu server update before this plugin update: article pages must expose their authenticated publication as `meta.siteId`. Existing synchronization pauses safely until the source is confirmed. Finish or stop old synchronization workers before replacing plugin files.

== Frequently Asked Questions ==

= Where are imported articles stored? =

They are standard WordPress posts under **Posts > All Posts**. They work with themes, feeds, search, caching, and SEO plugins like other posts.

= Does the plugin delete content? =

No. A successfully completed synchronization can move a missing imported article to draft. Uninstalling the plugin retains all imported posts, tags, and media.

= Will synchronization overwrite WordPress edits? =

Not in the default safe update mode. The plugin detects local changes to the title, slug, excerpt, and content and skips that post. Administrators can explicitly select overwrite or new-posts-only behavior.

= Why did the scheduled synchronization not run at the exact time? =

WP-Cron is triggered by site traffic. For predictable production scheduling, invoke the `topiqu_sync_cron` event from a real system cron or WP-CLI.

= Does it import translations? =

Topiqu Sync imports the primary source-language article. Full WPML or Polylang translation mapping is not included.

= What if synchronization stays locked after a server crash? =

The current owner releases its lock after normal completion or PHP error shutdown. After abrupt process termination, open **Settings > Topiqu Sync > Synchronization recovery**. First verify that the worker terminated. A heartbeat from the last 15 minutes blocks recovery; stale locks require an explicit administrator confirmation and matching owner. Legacy locks without heartbeat information also require verified operator recovery. Locks never expire automatically, so a slow active import is not replaced merely because time elapsed. Do not delete an active lock manually.

= How are existing imports associated with a publication? =

Older imports have no trustworthy source metadata. The plugin never guesses from article IDs, URLs or a changed API key. Confirm the configured publication and explicitly opt into legacy adoption only after checking those posts belong to it. Post content, local edits and other metadata are preserved. Leave adoption unchecked to preserve uncertain historical posts; new imports then use separate identities. Source changes and adoption cannot run while synchronization owns the lock.

== Privacy ==

Topiqu Sync does not track visitors and does not collect analytics. The optional live product cards count card clicks per article and product, without identifying the reader. An administrator explicitly configures the external Topiqu service. See the **External services** section for the data sent during synchronization.

== Changelog ==

= 1.2.0 =

* Optional live product cards: imported cards can show the current price and availability and turn into a plain link when a product is no longer sold. Turn it on under **Settings > Topiqu Sync**.

= 1.1.0 =

* Request article bodies in the WordPress format: Topiqu blocks become theme-friendly markup, YouTube videos become WordPress embeds, and polls and quizzes show a static version with a link to answer them.
* Add the answer summary, key takeaways, FAQ, sources and cover image credit to imported posts.
* Point links between imported articles to their WordPress posts.
* Load a small stylesheet for Topiqu blocks on imported posts.
* Re-import an article only when its content changes, not whenever it is read. The first synchronization after the update refreshes every unedited post once.
* Tie imported posts to a verified publication. After updating, confirm the publication under **Settings > Topiqu Sync**; synchronization pauses until then. Posts imported by 1.0.0 are adopted only when you opt in.
* Replace the abandoned-lock command with a guarded **Synchronization recovery** screen; active synchronizations are never taken over.
* Never draft missing posts after an incomplete or changing article list, and limit API responses to 16 MB.

= 1.0.0 =

* Initial public release.
* Import and update native posts, tags, metadata, publication dates, and featured images.
* Add safe, overwrite, and new-posts-only update policies.
* Add complete-scan reconciliation, manual synchronization, WP-Cron scheduling, and concurrent-run locking.

== Upgrade Notice ==

= 1.2.0 =

Adds optional live product cards. Nothing changes until you turn them on.

= 1.1.0 =

Confirm the publication under Settings > Topiqu Sync after updating; synchronization pauses until you do. Imported posts gain their FAQ, summary, sources, embeds and block styling on the next synchronization.
