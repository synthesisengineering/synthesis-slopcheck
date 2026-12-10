<?php
// Run inside WP-CLI on a disposable WordPress installation with this plugin active.
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || empty( $args[0] ) ) { exit( 1 ); }
function synthesis_assert_request_case( $condition, $message ) {
    if ( ! $condition ) { \WP_CLI::error( $message ); }
}
$cases=json_decode( file_get_contents( $args[0] ), true );
foreach ( $cases as $case ) {
    $input=\Synthesis\StoryReview\validate_input( $case['input'] );
    $plan=\Synthesis\StoryReview\native_request( $input, $case['payload']['gameListings'] ?? null );
    synthesis_assert_request_case( $plan['system'] === $case['system'] && $plan['max'] === $case['max'] && $plan['payload'] === $case['payload'], 'The native request differs for ' . $case['name'] );
}
\WP_CLI::success( count( $cases ) . ' native requests match the standalone reviewer.' );
