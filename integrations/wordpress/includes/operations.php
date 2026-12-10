<?php
namespace Synthesis\StoryReview;
defined( 'ABSPATH' ) || exit;

function ledger_table() {
    global $wpdb;
    return $wpdb->prefix . 'story_review_ops';
}

function install_ledger() {
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $table = ledger_table();
    $charset = $wpdb->get_charset_collate();
    dbDelta( "CREATE TABLE $table (
        receipt varchar(64) NOT NULL,
        fingerprint varchar(64) NOT NULL,
        state varchar(16) NOT NULL,
        started bigint(20) unsigned NOT NULL,
        PRIMARY KEY  (receipt),
        KEY activity (started,state)
    ) ENGINE=InnoDB $charset;" );
    if ( ! $wpdb->get_var( $wpdb->prepare( "SELECT receipt FROM %i WHERE receipt='lock'", $table ) ) ) {
        $wpdb->insert( $table, array( 'receipt'=>'lock', 'fingerprint'=>'', 'state'=>'lock', 'started'=>0 ) );
    }
    if ( $wpdb->get_var( $wpdb->prepare( "SELECT receipt FROM %i WHERE receipt='lock'", $table ) ) ) {
        update_option( 'synthesis_story_review_ledger_version', '1', false );
    }
}

function expire_receipts() {
    global $wpdb;
    $table = ledger_table();
    $wpdb->query( $wpdb->prepare( "DELETE FROM %i WHERE started < %d AND receipt <> 'lock'", $table, time() - DAY_IN_SECONDS ) );
}

function receipt_id( $post_id, $operation ) {
    if ( ! is_string( $operation ) || ! wp_is_uuid( $operation, 4 ) ) {
        throw new \InvalidArgumentException( 'A review needs a new operation ID.' );
    }
    return hash_hmac( 'sha256', get_current_blog_id() . '|' . get_current_user_id() . '|' . $post_id . '|' . $operation, wp_salt( 'auth' ) );
}

function receipt_status( $receipt ) {
    global $wpdb;
    $table = ledger_table();
    return $wpdb->get_row( $wpdb->prepare( "SELECT state,fingerprint,started FROM %i WHERE receipt=%s AND started>=%d", $table, $receipt, time() - DAY_IN_SECONDS ), ARRAY_A );
}

function problem( $code, $wording, $status, $attempt = 'not-started' ) {
    return new \WP_Error( 'story_review_' . $code, $wording, array( 'status'=>$status, 'attempt'=>$attempt ) );
}

function settle( $receipt, $state ) {
    global $wpdb;
    return $wpdb->update( ledger_table(), array( 'state'=>$state ), array( 'receipt'=>$receipt, 'state'=>'pending' ) );
}

// The sentinel row serializes the budget check and the insert across PHP workers.
// The transaction ends before any provider request. No submitted text is stored.
function reserve( $receipt, $fingerprint, $settings ) {
    global $wpdb;
    $table = ledger_table();
    if ( get_option( 'synthesis_story_review_ledger_version' ) !== '1' ) { enable(); }
    $unavailable = problem( 'storage', 'The site could not reserve a review. Your story is still open.', 503 );
    if ( false === $wpdb->query( 'START TRANSACTION' ) ) { return $unavailable; }
    try {
        if ( false === $wpdb->query( $wpdb->prepare( "UPDATE %i SET started=started+1 WHERE receipt='lock'", $table ) ) || $wpdb->rows_affected !== 1 ) {
            throw new \RuntimeException();
        }
        $now = time();
        if ( false === $wpdb->query( $wpdb->prepare( "DELETE FROM %i WHERE started < %d AND receipt <> 'lock'", $table, $now - DAY_IN_SECONDS ) ) ||
             false === $wpdb->query( $wpdb->prepare( "UPDATE %i SET state='unknown' WHERE state='pending' AND started < %d", $table, $now - 600 ) ) ) {
            throw new \RuntimeException();
        }
        $previous = receipt_status( $receipt );
        if ( $wpdb->last_error ) { throw new \RuntimeException(); }
        $result = true;
        if ( $previous && ! hash_equals( $previous['fingerprint'], $fingerprint ) ) {
            $result = problem( 'changed', 'This attempt belongs to a different story or review configuration.', 409, 'used' );
        } elseif ( $previous && $previous['state'] !== 'not-started' ) {
            $result = problem( 'duplicate', 'This review was already requested. Check its status before starting a new one.', 409, $previous['state'] );
        } else {
            $used = $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE started >= %d AND state IN ('pending','used','unknown')", $table, intdiv( $now, DAY_IN_SECONDS ) * DAY_IN_SECONDS ) );
            $active = $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE state='pending'", $table ) );
            if ( null === $used || null === $active ) { throw new \RuntimeException(); }
            if ( intval( $used ) >= $settings['daily'] || intval( $active ) >= $settings['concurrent'] ) {
                $result = problem( 'allowance', 'The site’s review allowance is full. You can keep editing or try the library example.', 429 );
            } else {
                $row = array( 'fingerprint'=>$fingerprint, 'state'=>'pending', 'started'=>$now );
                $written = $previous ? $wpdb->update( $table, $row, array( 'receipt'=>$receipt ) ) : $wpdb->insert( $table, array( 'receipt'=>$receipt ) + $row );
                if ( $written !== 1 ) { throw new \RuntimeException(); }
            }
        }
        if ( false === $wpdb->query( 'COMMIT' ) ) { throw new \RuntimeException(); }
        return $result;
    } catch ( \Throwable $error ) {
        $wpdb->query( 'ROLLBACK' );
        return $unavailable;
    }
}
