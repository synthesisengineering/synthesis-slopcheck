<?php
defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

function synthesis_story_review_remove_site_data() {
    global $wpdb;
    wp_clear_scheduled_hook( 'synthesis_story_review_expire' );
    $wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'story_review_ops' ) );
    delete_option( 'synthesis_story_review_ledger_version' );
    delete_option( 'synthesis_story_review_settings' );
}
function synthesis_story_review_uninstall() {
    if ( is_multisite() ) {
        $offset = 0;
        do {
            $sites = get_sites( array( 'fields'=>'ids', 'number'=>100, 'offset'=>$offset ) );
            foreach ( $sites as $site_id ) {
                switch_to_blog( $site_id );
                synthesis_story_review_remove_site_data();
                restore_current_blog();
            }
            $offset += count( $sites );
        } while ( count( $sites ) === 100 );
    } else {
        synthesis_story_review_remove_site_data();
    }
}
synthesis_story_review_uninstall();
