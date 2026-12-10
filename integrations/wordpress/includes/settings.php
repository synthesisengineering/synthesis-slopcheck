<?php
namespace Synthesis\StoryReview;
defined( 'ABSPATH' ) || exit;
function settings() {
    return wp_parse_args( (array) get_option( SETTINGS, array() ), array(
        'mode'=>'demo', 'provider'=>'', 'model'=>'', 'service'=>'', 'retention'=>'',
        'roles'=>array( 'administrator', 'editor', 'author' ), 'daily'=>20, 'concurrent'=>2,
    ) );
}
function may_review() {
    return (bool) array_intersect( wp_get_current_user()->roles, settings()['roles'] );
}
function sanitize_settings( $raw ) {
    if ( ! is_array( $raw ) ) { return settings(); }
    $mode = $raw['mode'] ?? 'demo';
    $roles = array_intersect( array_keys( wp_roles()->roles ), (array) ( $raw['roles'] ?? array() ) );
    $out = array( 'mode'=>in_array( $mode, array( 'native','private','demo' ), true ) ? $mode : 'demo',
        'roles'=>array_values( $roles ), 'provider'=>sanitize_key( $raw['provider'] ?? '' ),
        'model'=>sanitize_text_field( $raw['model'] ?? '' ), 'retention'=>sanitize_text_field( $raw['retention'] ?? '' ),
        'service'=>untrailingslashit( esc_url_raw( $raw['service'] ?? '', array( 'https' ) ) ),
        'daily'=>min( 10000, max( 1, intval( $raw['daily'] ?? 20 ) ) ),
        'concurrent'=>min( 50, max( 1, intval( $raw['concurrent'] ?? 2 ) ) ) );
    $address = wp_parse_url( $out['service'] );
    if ( $mode === 'private' && ( empty( $address['host'] ) || ( $address['scheme'] ?? '' ) !== 'https' || isset( $address['user'] ) || isset( $address['pass'] ) || isset( $address['fragment'] ) || isset( $address['query'] ) || ! $out['retention'] || ! service_token() ) ) {
        add_settings_error( SETTINGS, 'private', __( 'Enter the private HTTPS service address and its retention notice. Set SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN on the host first.', 'synthesis-story-review' ) );
        return settings();
    }
    if ( $mode === 'native' && ( ! $out['model'] || ! $out['provider'] || ! in_array( $out['provider'], providers(), true ) ) ) {
        add_settings_error( SETTINGS, 'provider', __( 'Choose a registered site connector and enter its model ID.', 'synthesis-story-review' ) );
        return settings();
    }
    return $out;
}
function service_token() {
    return defined( 'SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN' ) ? SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN : getenv( 'SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN' );
}
function providers() {
    return class_exists( '\\WordPress\\AiClient\\AiClient' ) ? \WordPress\AiClient\AiClient::defaultRegistry()->getRegisteredProviderIds() : array();
}
function settings_screen() {
    if ( ! current_user_can( 'manage_options' ) ) { return; }
    $s=settings(); $name=SETTINGS;
    ?>
    <div class="wrap"><h1><?php esc_html_e( 'Story Review settings', 'synthesis-story-review' ); ?></h1>
    <p><?php esc_html_e( 'Writers can practice with the library feature as soon as the plugin is installed. Choose where a live story goes and which roles can request a reading.', 'synthesis-story-review' ); ?></p>
    <form method="post" action="options.php"><?php settings_fields( SETTINGS ); ?>
    <table class="form-table"><tbody>
    <tr><th><label for="ssr-mode"><?php esc_html_e( 'Review connection', 'synthesis-story-review' ); ?></label></th><td><select id="ssr-mode" name="<?php echo esc_attr( $name ); ?>[mode]">
    <?php foreach ( array( 'demo'=>__( 'Practice only', 'synthesis-story-review' ), 'native'=>__( 'WordPress site connector', 'synthesis-story-review' ), 'private'=>__( 'Publisher’s Story Review service', 'synthesis-story-review' ) ) as $id=>$label ) : ?>
    <option value="<?php echo esc_attr( $id ); ?>" <?php selected( $s['mode'], $id ); ?>><?php echo esc_html( $label ); ?></option><?php endforeach; ?></select></td></tr>
    <tr><th><label for="ssr-provider"><?php esc_html_e( 'Site connector', 'synthesis-story-review' ); ?></label></th><td><select id="ssr-provider" name="<?php echo esc_attr( $name ); ?>[provider]"><option value=""></option>
    <?php foreach ( providers() as $id ) : ?><option <?php selected( $s['provider'], $id ); ?>><?php echo esc_html( $id ); ?></option><?php endforeach; ?></select>
    <p class="description"><?php esc_html_e( 'Connect the account once under Settings → Connectors. The writer sees the selected provider and model before a live review.', 'synthesis-story-review' ); ?></p></td></tr>
    <?php foreach ( array( 'model'=>__( 'Model ID at the site connector', 'synthesis-story-review' ), 'service'=>__( 'Private service HTTPS address', 'synthesis-story-review' ), 'retention'=>__( 'Private service retention notice', 'synthesis-story-review' ), 'daily'=>__( 'Reviews allowed per UTC day', 'synthesis-story-review' ), 'concurrent'=>__( 'Simultaneous reviews allowed', 'synthesis-story-review' ) ) as $key=>$label ) : ?>
    <tr><th><label for="ssr-<?php echo esc_attr( $key ); ?>"><?php echo esc_html( $label ); ?></label></th><td><input class="regular-text" id="ssr-<?php echo esc_attr( $key ); ?>" type="<?php echo in_array( $key, array( 'daily','concurrent' ), true ) ? 'number' : 'text'; ?>" name="<?php echo esc_attr( $name . '[' . $key . ']' ); ?>" value="<?php echo esc_attr( $s[$key] ); ?>"/></td></tr>
    <?php endforeach; ?><tr><th><?php esc_html_e( 'Roles allowed to run a review', 'synthesis-story-review' ); ?></th><td>
    <?php foreach ( wp_roles()->roles as $id=>$role ) : ?><label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[roles][]" value="<?php echo esc_attr( $id ); ?>" <?php checked( in_array( $id,$s['roles'],true ) ); ?>><?php echo esc_html( translate_user_role( $role['name'] ) ); ?></label><br><?php endforeach; ?>
    </td></tr></tbody></table><?php submit_button(); ?></form></div><?php
}
