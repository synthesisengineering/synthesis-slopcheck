<?php
// The package test loads the built adapter directly. WP-CLI uses the active plugin.
if ( defined( 'WP_CLI' ) && WP_CLI ) {
    $fixture = $args[0];
} elseif ( PHP_SAPI === 'cli' && isset( $argv[1], $argv[2] ) ) {
    define( 'ABSPATH', __DIR__ . '/' );
    // The standalone package test runs without WordPress. Its record fixtures all use absolute URLs.
    function wp_parse_url( $url ) { return parse_url( $url ); }
    require $argv[1] . '/includes/input.php';
    $fixture = $argv[2];
} else { exit( 1 ); }
$cases = json_decode( file_get_contents( $fixture ), true, 512, JSON_THROW_ON_ERROR );
$failures = array();
foreach ( $cases as $case ) {
    try {
        $input = \Synthesis\StoryReview\validate_input( $case['input'] );
        $records = $input['sources'] ?? ( isset( $input['source'] ) ? array( $input['source'] ) : array() );
        if ( $records !== $case['records'] ) { throw new RuntimeException( 'The reporting record changed.' ); }
        $plan = \Synthesis\StoryReview\native_request( $input, $case['payload']['gameListings'] ?? null );
        if ( $plan['system'] !== $case['system'] || $plan['max'] !== $case['max'] || $plan['payload'] !== $case['payload'] ) {
            throw new RuntimeException( 'The editorial request differs.' );
        }
    } catch ( Throwable $error ) {
        $failures[] = $case['name'] . ': ' . $error->getMessage();
    }
}
if ( $failures ) { throw new RuntimeException( implode( "\n", $failures ) ); }
echo count( $cases ) . " native requests match the standalone reviewer.\n";
