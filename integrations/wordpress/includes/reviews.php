<?php
namespace Synthesis\StoryReview;
defined( 'ABSPATH' ) || exit;

function can_review_post( $request ) {
    if ( ! wp_verify_nonce( $request->get_header( 'X-WP-Nonce' ), 'wp_rest' ) ) {
        return problem( 'session', 'Reopen the post to refresh your WordPress editing session.', 403 );
    }
    $post = get_post( (int) $request['id'] );
    if ( ! $post || ! post_type_supports( $post->post_type, 'editor' ) ||
        ! current_user_can( 'edit_post', $post->ID ) || ! may_review() ) {
        return problem( 'permission', 'Only an authorized editor of this post can request or retrieve a review.', 403 );
    }
    return true;
}

function register_reviews() {
    $path = '/posts/(?P<id>[1-9]\d*)/reviews';
    register_rest_route( API, $path, array(
        'methods'=>'POST', 'callback'=>__NAMESPACE__ . '\\run_review', 'permission_callback'=>__NAMESPACE__ . '\\can_review_post',
    ) );
    register_rest_route( API, $path . '/(?P<operation>[a-fA-F0-9-]{36})', array(
        'methods'=>'GET', 'callback'=>__NAMESPACE__ . '\\read_status', 'permission_callback'=>__NAMESPACE__ . '\\can_review_post',
    ) );
}

function read_status( $request ) {
    try {
        $row = receipt_status( receipt_id( $request['id'], $request['operation'] ) );
    } catch ( \InvalidArgumentException $error ) {
        return problem( 'input', $error->getMessage(), 400 );
    }
    if ( ! $row ) { return problem( 'missing', 'There is no current receipt for this attempt.', 404, 'unknown' ); }
    $state = $row['state'] === 'pending' && intval( $row['started'] ) < time() - 600 ? 'unknown' : $row['state'];
    return response( array( 'state'=>$state ) );
}

function response( $data ) {
    $reply = rest_ensure_response( $data );
    $reply->header( 'Cache-Control', 'no-store, private' );
    return $reply;
}

function native_builder( $settings, $plan ) {
    $registry = \WordPress\AiClient\AiClient::defaultRegistry();
    $model = $registry->getProviderModel( $settings['provider'], $settings['model'] );
    $timeout = new \WordPress\AiClient\Providers\Http\DTO\RequestOptions();
    $timeout->setTimeout( 240.0 );
    // The Ollama connector resolves its own generation timeout after reading the
    // generic request options. Its per-call option also honors the site's filter.
    if ( $settings['provider'] === 'ollama' ) {
        $config = $model->getConfig();
        $config->setCustomOption( 'ollama.request_timeout', $timeout->getTimeout() );
        // Match the local standalone reviewer on the connector's OpenAI-compatible route.
        $config->setCustomOption( 'reasoning_effort', 'none' );
        $config->setTemperature( 0.0 );
    }
    $builder = wp_ai_client_prompt( wp_json_encode( $plan['payload'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) )
        ->using_model( $model )->using_system_instruction( $plan['system'] )
        ->using_max_tokens( $plan['max'] )->as_json_response()->using_request_options( $timeout );
    if ( true !== $builder->is_supported_for_text_generation() ) {
        throw new \RuntimeException( 'The selected model cannot run the editorial request.' );
    }
    return $builder;
}

function service_request( $settings, $method, $path, $body = null, $headers = array() ) {
    $options = array(
        'method'=>$method, 'timeout'=>$method === 'GET' ? 12 : 250, 'redirection'=>0, 'limit_response_size'=>2*MB_IN_BYTES,
        'headers'=>$headers + array( 'Authorization'=>'Bearer ' . service_token(), 'Content-Type'=>'application/json' ),
    );
    if ( $body !== null ) { $options['body'] = wp_json_encode( $body ); }
    return wp_remote_request( $settings['service'] . $path, $options );
}

function run_review( $request ) {
    $settings = settings();
    if ( ! wp_supports_ai() || ! in_array( $settings['mode'], array( 'native','private' ), true ) ) {
        return problem( 'disabled', 'Live reviews are off on this site. You can still use the library example.', 403 );
    }
    $body = $request->get_json_params();
    try {
        if ( ! is_array( $body ) || array_diff( array_keys( $body ), array( 'operation','input','games' ) ) ) {
            throw new \InvalidArgumentException( 'Send the story and its review operation.' );
        }
        $receipt = receipt_id( $request['id'], $body['operation'] ?? '' );
        $input = validate_input( $body['input'] ?? null );
        $plan = native_request( $input, $body['games'] ?? null );
    } catch ( \InvalidArgumentException $error ) {
        return problem( 'input', $error->getMessage(), 400 );
    }
    $private = $settings['mode'] === 'private';
    try {
        if ( $private ) {
            if ( ! service_token() ) { throw new \RuntimeException(); }
            $meta = service_request( $settings, 'GET', '/v1/reviews/meta' );
            $service = json_decode( wp_remote_retrieve_body( $meta ), true );
            $pin = $service['fingerprint'] ?? '';
            if ( wp_remote_retrieve_response_code( $meta ) !== 200 || ! is_string( $pin ) || ! preg_match( '/^[a-f0-9]{64}$/D', $pin ) ) { throw new \RuntimeException(); }
            $destination = array( $settings['service'], $pin );
        } else {
            $builder = native_builder( $settings, $plan );
            $destination = array( $settings['provider'], $settings['model'], $plan['system'] );
        }
    } catch ( \Throwable $error ) {
        return problem( 'unavailable', 'The site’s review connection is unavailable. Your administrator can check its provider and model. Your story is still open.', 503 );
    }
    $fingerprint = hash_hmac( 'sha256', wp_json_encode( array( $input, $plan['payload'], $destination ) ), wp_salt( 'auth' ) );
    $reserved = reserve( $receipt, $fingerprint, $settings );
    $replay = $private && is_wp_error( $reserved ) && $reserved->get_error_code() === 'story_review_duplicate' &&
        in_array( $reserved->get_error_data()['attempt'], array( 'used','unknown' ), true );
    if ( is_wp_error( $reserved ) && ! $replay ) { return $reserved; }
    try {
        if ( $private ) {
            $remote = service_request( $settings, 'POST', '/v1/reviews', $input, array( 'Idempotency-Key'=>$receipt, 'X-SlopCheck-Review-Fingerprint'=>$pin ) );
            $document = json_decode( wp_remote_retrieve_body( $remote ), true );
            if ( wp_remote_retrieve_response_code( $remote ) !== 200 || ( $document['fingerprint'] ?? '' ) !== $pin ) {
                $attempt = $document['error']['attempt'] ?? 'unknown';
                $state = in_array( $attempt, array( 'not-started','used' ), true ) ? $attempt : 'unknown';
                settle( $receipt, $state );
                return problem( 'private', 'The private service could not return this reading. Check this attempt before requesting another.', 503, $state );
            }
            $data = array( 'mode'=>'private', 'review'=>$document );
        } else {
            $result = $builder->generate_text_result();
            if ( is_wp_error( $result ) ) { throw new \RuntimeException(); }
            $provider = $result->getProviderMetadata()->getId();
            $model = $result->getModelMetadata()->getId();
            settle( $receipt, 'used' );
            if ( $provider !== $settings['provider'] || $model !== $settings['model'] ) {
                return problem( 'model', 'The connector returned a different reviewer from the one selected. Ask your administrator to check its model ID.', 502, 'used' );
            }
            $data = array( 'mode'=>'native', 'raw'=>$result->toText(), 'provider'=>$provider, 'model'=>$model, 'usage'=>$result->getTokenUsage()->toArray() );
        }
        settle( $receipt, 'used' );
        return response( $data );
    } catch ( \Throwable $error ) {
        settle( $receipt, 'unknown' );
        return problem( 'interrupted', 'The provider’s answer did not arrive. This attempt may have used the site’s allowance. Your draft is still available.', 503, 'unknown' );
    }
}
