<?php
require __DIR__ . '/wordpress-fixture.php';
require __DIR__ . '/../../wordpress/topiqu-sync/includes/class-topiqu-api.php';
require __DIR__ . '/../../wordpress/topiqu-sync/includes/class-topiqu-source.php';
require __DIR__ . '/../../wordpress/topiqu-sync/includes/class-topiqu-lock.php';
require __DIR__ . '/../../wordpress/topiqu-sync/includes/class-topiqu-sync.php';
require __DIR__ . '/../../wordpress/topiqu-sync/includes/class-topiqu-content.php';

$source = hash('sha256', "site-a\nhttps://service.test");
$other = hash('sha256', "site-b\nhttps://service.test");
$import = static function (string $remote_id, string $source, string $status = 'publish'): int {
    $id = wp_insert_post(array('post_title' => $remote_id, 'post_status' => $status));
    update_post_meta($id, '_topiqu_article_id', $remote_id);
    update_post_meta($id, '_topiqu_source', $source);
    return $id;
};
$linked = $import('remote-a', $source);
$import('remote-c', $other);
$import('remote-d', $source, 'draft');

$content = new Topiqu_Content();
$html = '<p><a href="https://blog.test/cs/clanky/a#steps" data-topiqu-article="remote-a">A</a> '
    . '<a data-topiqu-article="remote-a" href="https://blog.test/cs/clanky/a">A again</a> '
    . '<a href="https://blog.test/cs/clanky/b" data-topiqu-article="remote-b">B</a> '
    . '<a href="https://blog.test/cs/clanky/c" data-topiqu-article="remote-c">C</a> '
    . '<a href="https://blog.test/cs/clanky/d" data-topiqu-article="remote-d">D</a> '
    . '<a href="https://example.test/">External</a></p>';
$GLOBALS['identity_lookup_queries'] = 0;
$rewritten = $content->rewrite_links($html, $source);
topiqu_check(str_contains($rewritten, '<a href="https://wp.test/?p=' . $linked . '#steps" data-topiqu-article="remote-a">A</a>'), 'Links to an imported article open its WordPress post, keeping the heading fragment');
topiqu_check(str_contains($rewritten, '<a data-topiqu-article="remote-a" href="https://wp.test/?p=' . $linked . '">A again</a>'), 'Attribute order does not matter');
topiqu_check(str_contains($rewritten, 'href="https://blog.test/cs/clanky/b"'), 'Links to articles not imported keep the Topiqu URL');
topiqu_check(str_contains($rewritten, 'href="https://blog.test/cs/clanky/c"'), 'Another publication with the same remote ID is never linked');
topiqu_check(str_contains($rewritten, 'href="https://blog.test/cs/clanky/d"'), 'Unpublished local copies are never linked');
topiqu_check(str_contains($rewritten, '<a href="https://example.test/">External</a>'), 'Unmarked links stay untouched');
$content->rewrite_links($html, $source);
topiqu_check(1 === $GLOBALS['identity_lookup_queries'], 'Permalinks are looked up once per request in one query');
topiqu_check('<p>No links</p>' === $content->rewrite_links('<p>No links</p>', $source), 'Content without marked links is returned unchanged');

// `revision` drives updates; `updatedAt` alone (a page view on Topiqu) no longer re-imports.
update_option('topiqu_sync_settings', topiqu_test_settings());
update_option('topiqu_sync_source', array('id' => 'site-a', 'namespace' => $source, 'url' => 'https://service.test', 'name' => 'Site A'));
$GLOBALS['remote_articles'] = array(
    array('id' => 'revision-a', 'title' => 'Revision A', 'content' => '<p>One</p>', 'revision' => 'hash-1', 'updatedAt' => '2026-11-27T10:00:00Z'),
);
$created = (new Topiqu_Sync())->run();
$GLOBALS['remote_articles'][0]['updatedAt'] = '2026-11-27T11:00:00Z';
$viewed = (new Topiqu_Sync())->run();
topiqu_check(!is_wp_error($created) && 1 === $created['created'] && 1 === $viewed['skipped'], 'A newer updatedAt with the same revision skips the post');
$GLOBALS['remote_articles'][0]['revision'] = 'hash-2';
$GLOBALS['remote_articles'][0]['content'] = '<p>Two</p>';
$changed = (new Topiqu_Sync())->run();
$revision_ids = get_posts(array('meta_key' => '_topiqu_article_id', 'meta_value' => 'revision-a', 'post_status' => 'any', 'fields' => 'ids'));
topiqu_check(1 === $changed['updated'] && '<p>Two</p>' === get_post($revision_ids[0])->post_content, 'A new revision updates the post');
topiqu_check(str_contains(end($GLOBALS['requests'])['url'], '&format=wordpress'), 'Articles are requested in the WordPress format');
