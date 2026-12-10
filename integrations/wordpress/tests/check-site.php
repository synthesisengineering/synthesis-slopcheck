<?php
// WP-CLI only. Exercises a temporary draft and operation receipts on an isolated test site.
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || empty( $args[0] ) ) { exit( 1 ); }
$saved = json_decode( file_get_contents( $args[0] ), true );
if ( empty( $saved['review']['fingerprint'] ) ) { \WP_CLI::error( 'Supply the installed practice fixture.' ); }
function story_review_expect( $condition, $message ) {
    if ( ! $condition ) { throw new \RuntimeException( $message ); }
}
$admins = get_users( array( 'role'=>'administrator', 'number'=>1 ) );
if ( ! $admins ) { \WP_CLI::error( 'The disposable site needs an administrator.' ); }
wp_set_current_user( $admins[0]->ID );
$post_id = wp_insert_post( array( 'post_title'=>'Fictional review workflow test', 'post_status'=>'draft', 'post_type'=>'post' ), true );
if ( is_wp_error( $post_id ) ) { \WP_CLI::error( 'Test draft could not be created.' ); }
$op = wp_generate_uuid4();
$input = $saved['input'];
$settings = array_merge( \Synthesis\StoryReview\settings(), array( 'mode'=>'private', 'service'=>'https://publisher.example.test', 'daily'=>10000, 'concurrent'=>50 ) );
add_filter( 'pre_option_' . \Synthesis\StoryReview\SETTINGS, function() use( $settings ) { return $settings; } );
if ( ! defined( 'SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN' ) ) { define( 'SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN', wp_generate_password( 40, false ) ); }
$posts = array(); $ids = array();
add_filter( 'pre_http_request', function( $pre, $options, $url ) use( $saved, &$posts ) {
    if ( strpos( $url, 'https://publisher.example.test/' ) !== 0 ) { return $pre; }
    story_review_expect( $options['redirection'] === 0, 'The private credential must stay on the configured service.' );
    story_review_expect( $options['headers']['Authorization'] === 'Bearer ' . SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN, 'The installation credential must reach the private service.' );
    $document = $saved['review'];
    if ( $options['method'] === 'POST' ) {
        $posts[] = $options['headers']['Idempotency-Key'];
        story_review_expect( json_decode( $options['body'], true ) == $saved['input'], 'The service must receive the submitted snapshot.' );
        story_review_expect( $options['headers']['X-SlopCheck-Review-Fingerprint'] === $document['fingerprint'], 'The reviewer must remain pinned.' );
    } else { $document = array( 'fingerprint'=>$document['fingerprint'] ); }
    return array( 'headers'=>array(), 'body'=>wp_json_encode($document), 'response'=>array( 'code'=>200,'message'=>'OK' ) );
}, 10, 3 );
$submit = function ( $nonce ) use( $post_id, $input, $op ) {
    $request = new \WP_REST_Request( 'POST', '/synthesis-story-review/v1/posts/' . $post_id . '/reviews' );
    if ( $nonce ) { $request->set_header( 'X-WP-Nonce', $nonce ); }
    $request->set_header( 'Content-Type', 'application/json' );
    $request->set_body( wp_json_encode( array( 'operation'=>$op, 'input'=>$input ) ) );
    return rest_do_request( $request );
};
try {
    $nonce=wp_create_nonce( 'wp_rest' );
    story_review_expect( $submit( '' )->get_status() === 403, 'A fresh editor nonce is required.' );
    $off = function () { return false; };
    add_filter( 'wp_supports_ai',$off );
    story_review_expect( $submit( $nonce )->get_status() === 403, 'The private route must respect the site AI setting.' );
    remove_filter( 'wp_supports_ai',$off );
    $receipt=\Synthesis\StoryReview\receipt_id( $post_id, $op );
    $ids[]=$receipt;
    $first=$submit( $nonce );
    story_review_expect( $first->get_status() === 200 && $first->get_data()['review']['fingerprint'] === $saved['review']['fingerprint'], 'A private result did not return.' );
    story_review_expect( $submit( $nonce )->get_status() === 200 && count($posts) === 2 && $posts[0] === $posts[1], 'The private retry did not reuse the exact key.' );
    story_review_expect( \Synthesis\StoryReview\receipt_status( $receipt )['state'] === 'used', 'The site did not record completion.' );
    $new=\Synthesis\StoryReview\receipt_id( $post_id,wp_generate_uuid4() );
    $ids[]=$new;
    $limited=\Synthesis\StoryReview\reserve( $new,hash( 'sha256','fictional' ),array( 'daily'=>1,'concurrent'=>1 ) );
    story_review_expect( is_wp_error( $limited ) && $limited->get_error_code() === 'story_review_allowance', 'A full allowance must stop before a second call.' );
    wp_set_current_user( 0 );
    story_review_expect( $submit( $nonce )->get_status() === 403, 'A signed-out reader cannot submit a post.' );
    \WP_CLI::success( 'Site permission, AI policy, private forwarding, replay, status and daily allowance passed. No provider call.' );
} finally {
    global $wpdb;
    foreach ( $ids as $id ) { $wpdb->delete( \Synthesis\StoryReview\ledger_table(), array( 'receipt'=>$id ) ); }
    wp_set_current_user( $admins[0]->ID );
    wp_delete_post( $post_id, true );
}
