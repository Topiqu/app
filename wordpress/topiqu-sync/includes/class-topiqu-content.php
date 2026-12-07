<?php

defined('ABSPATH') || exit;

/**
 * Presentation of imported posts. Topiqu marks a link to another of its articles with
 * `data-topiqu-article`; when that article is imported too, readers stay on this site. The
 * rewrite happens on display, so a later import fixes older posts and stored content stays as
 * imported (safe-update edit detection compares it).
 */
final class Topiqu_Content {
    private const ARTICLE = '/\sdata-topiqu-article="([A-Za-z0-9_-]{1,128})"/';
    private const MAX_LINKS = 200;

    /** Local permalinks per source and remote article ID; '' remembers a miss. */
    private array $permalinks = array();

    public function boot(): void {
        add_filter('the_content', array($this, 'filter'), 20);
        add_action('wp_enqueue_scripts', array($this, 'enqueue'));
    }

    public function enqueue(): void {
        if (is_singular('post') && get_post_meta((int) get_queried_object_id(), '_topiqu_article_id', true)) {
            $this->enqueue_style();
        }
    }

    public function filter($content) {
        if (!is_string($content) || !str_contains($content, 'topiqu-')) return $content;
        $post_id = (int) get_the_ID();
        $source = $post_id ? (string) get_post_meta($post_id, '_topiqu_source', true) : '';
        if ('' === $source) return $content;
        // Archives and feeds that print full posts never ran the singular check above.
        $this->enqueue_style();
        if (str_contains($content, 'data-topiqu-product')) $this->enqueue_cards();
        return $this->rewrite_links($content, $source);
    }

    public function rewrite_links(string $content, string $source): string {
        if (!preg_match_all(self::ARTICLE, $content, $matches)) return $content;
        $links = $this->permalinks(array_slice(array_values(array_unique($matches[1])), 0, self::MAX_LINKS), $source);
        if (!$links) return $content;
        return preg_replace_callback('/<a\b[^>]*>/i', function (array $tag) use ($links): string {
            if (!preg_match(self::ARTICLE, $tag[0], $id) || empty($links[$id[1]])) return $tag[0];
            // The fragment points at a heading; the imported copy keeps the heading IDs.
            $fragment = preg_match('/\shref="[^"#]*(#[^"]*)"/i', $tag[0], $hash) ? $hash[1] : '';
            $href = ' href="' . esc_url($links[$id[1]] . $fragment) . '"';
            $replaced = preg_replace_callback('/\shref="[^"]*"/i', static fn () => $href, $tag[0], 1, $count);
            return $count ? $replaced : $tag[0];
        }, $content) ?? $content;
    }

    private function permalinks(array $ids, string $source): array {
        $known = $this->permalinks[$source] ?? array();
        $missing = array_values(array_diff($ids, array_keys($known)));
        if ($missing) {
            global $wpdb;
            $placeholders = implode(',', array_fill(0, count($missing), '%s'));
            $rows = $wpdb->get_results($wpdb->prepare(
                "SELECT article.meta_value AS remote_id, MIN(p.ID) AS post_id FROM {$wpdb->posts} p
                INNER JOIN {$wpdb->postmeta} source ON source.post_id = p.ID AND source.meta_key = '_topiqu_source' AND source.meta_value = %s
                INNER JOIN {$wpdb->postmeta} article ON article.post_id = p.ID AND article.meta_key = '_topiqu_article_id'
                WHERE p.post_type = 'post' AND p.post_status = 'publish' AND article.meta_value IN ({$placeholders})
                GROUP BY article.meta_value",
                array_merge(array($source), $missing)
            ));
            foreach ($missing as $id) $known[$id] = '';
            foreach (is_array($rows) ? $rows : array() as $row) {
                $url = get_permalink((int) $row->post_id);
                if (is_string($url) && '' !== $url) $known[(string) $row->remote_id] = $url;
            }
            $this->permalinks[$source] = $known;
        }
        return array_filter(array_intersect_key($known, array_flip($ids)));
    }

    /** Off unless the administrator turned it on: the script contacts Topiqu from the reader's browser. */
    private function enqueue_cards(): void {
        $settings = get_option('topiqu_sync_settings', array());
        if (empty($settings['live_cards'])) return;
        wp_enqueue_script('topiqu-sync-cards', plugins_url('assets/topiqu-cards.js', TOPIQU_SYNC_FILE), array(), TOPIQU_SYNC_VERSION, array('strategy' => 'defer', 'in_footer' => true));
    }

    private function enqueue_style(): void {
        wp_enqueue_style('topiqu-sync-content', plugins_url('assets/topiqu-content.css', TOPIQU_SYNC_FILE), array(), TOPIQU_SYNC_VERSION);
    }
}
