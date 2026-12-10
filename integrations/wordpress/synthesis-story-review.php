<?php
/**
 * Plugin Name: Synthesis Story Review
 * Description: A second editorial read inside the block editor. Compare a passage with your reporting and decide what to change or keep.
 * Version: 0.1.0
 * Requires at least: 7.0
 * Requires PHP: 7.4
 * Author: Synthesis Engineering
 * License: MIT
 * Text Domain: synthesis-story-review
 */
namespace Synthesis\StoryReview;
defined( 'ABSPATH' ) || exit;

const VERSION = '0.1.0';
const SETTINGS = 'synthesis_story_review_settings';
const API = 'synthesis-story-review/v1';
require_once __DIR__ . '/includes/settings.php';
require_once __DIR__ . '/includes/input.php';
require_once __DIR__ . '/includes/operations.php';
require_once __DIR__ . '/includes/reviews.php';

function enable() {
    install_ledger();
    if ( ! wp_next_scheduled( 'synthesis_story_review_expire' ) ) {
        wp_schedule_event( time() + HOUR_IN_SECONDS, 'hourly', 'synthesis_story_review_expire' );
    }
}
register_activation_hook( __FILE__, __NAMESPACE__ . '\\enable' );
register_deactivation_hook( __FILE__, function () { wp_clear_scheduled_hook( 'synthesis_story_review_expire' ); } );
add_action( 'synthesis_story_review_expire', __NAMESPACE__ . '\\expire_receipts' );
add_action( 'admin_menu', function () {
    add_management_page( __( 'Story Review', 'synthesis-story-review' ), __( 'Story Review', 'synthesis-story-review' ), 'edit_posts', 'synthesis-story-review', function () {
        echo '<div class="wrap"><div id="synthesis-story-review-practice"></div></div>';
    } );
    add_options_page( __( 'Story Review settings', 'synthesis-story-review' ), __( 'Story Review', 'synthesis-story-review' ), 'manage_options', 'synthesis-story-review-settings', __NAMESPACE__ . '\\settings_screen' );
} );
add_action( 'admin_init', function () {
    register_setting( SETTINGS, SETTINGS, array( 'sanitize_callback' => __NAMESPACE__ . '\\sanitize_settings' ) );
} );
function load_editor( $practice = false ) {
    if ( ! current_user_can( 'edit_posts' ) && ! current_user_can( 'edit_pages' ) ) { return; }
    $config = settings();
    $boot = array(
        'base' => plugins_url( '/', __FILE__ ), 'mode' => $config['mode'],
        'enabled' => wp_supports_ai() && may_review(), 'practice' => $practice,
        'destination' => $config['mode'] === 'private' ? wp_parse_url( $config['service'], PHP_URL_HOST ) : trim( $config['provider'] . ' ' . $config['model'] ),
        'adminUrl' => current_user_can( 'manage_options' ) ? admin_url( 'options-general.php?page=synthesis-story-review-settings' ) : '',
        'retention' => $config['retention'],
    );
    $handles = $practice ? array( 'wp-i18n' ) : array( 'wp-api-fetch', 'wp-data', 'wp-element', 'wp-i18n', 'wp-rich-text', 'wp-plugins', 'wp-editor' );
    foreach ( $handles as $handle ) { wp_enqueue_script( $handle ); }
    wp_add_inline_script( 'wp-i18n', 'window.synthesisStoryReview = ' . wp_json_encode( $boot, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT ) . ';', 'after' );
    wp_enqueue_script_module( 'synthesis-story-review', plugins_url( 'assets/editor.mjs', __FILE__ ), array(), VERSION );
    wp_enqueue_style( 'synthesis-story-review', plugins_url( 'assets/host.css', __FILE__ ), array(), VERSION );
}
add_action( 'enqueue_block_editor_assets', function () {
    $screen = get_current_screen();
    if ( $screen && $screen->base === 'post' ) { load_editor(); }
} );
add_action( 'admin_enqueue_scripts', function ( $page ) {
    if ( 'tools_page_synthesis-story-review' === $page ) { load_editor( true ); }
} );
add_action( 'rest_api_init', __NAMESPACE__ . '\\register_reviews' );
