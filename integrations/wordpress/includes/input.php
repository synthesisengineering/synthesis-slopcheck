<?php
namespace Synthesis\StoryReview;
defined( 'ABSPATH' ) || exit;
function instructions() {
    static $data;
    if ( ! $data ) { $data = json_decode( file_get_contents( __DIR__ . '/instructions.json' ), true ); }
    if ( ! is_array( $data ) ) { throw new \RuntimeException( 'The packaged editorial rubric is unavailable.' ); }
    return $data;
}
function units( $text ) {
    // A non-BMP character occupies two JavaScript string units. PCRE ships with PHP.
    return preg_match_all( '/./us', $text ) + preg_match_all( '/[\x{10000}-\x{10FFFF}]/u', $text );
}
function text_field( $value, $limit ) {
    if ( ! is_string( $value ) || ! preg_match( '/\S/u', $value ) || units( $value ) > $limit ) {
        throw new \InvalidArgumentException( 'Check the length of the draft and its optional fields.' );
    }
    return $value;
}
function numbered( $text ) {
    $rows=array();
    foreach ( preg_split( '/[\r\n]+/u', $text ) as $line ) {
        $line=preg_replace( '/^[\s\x{FEFF}]+|[\s\x{FEFF}]+$/u', '', $line );
        if ( $line !== '' ) { $rows[]=array( 'paragraph'=>count($rows)+1, 'text'=>$line ); }
    }
    return $rows;
}
function normalized( $text ) { return trim( preg_replace( '/\s+/u', ' ', $text ) ); }
function validate_input( $value ) {
    if ( ! is_array( $value ) || array_diff( array_keys( $value ), array( 'draftId','draft','genre','excerpt','assignment','question','source','sources','coverage' ) ) ) {
        throw new \InvalidArgumentException( 'Supply a story and any reporting records.' );
    }
    $out=array( 'draftId'=>text_field( $value['draftId'] ?? null,160 ), 'draft'=>text_field( $value['draft'] ?? null,48000 ), 'genre'=>$value['genre'] ?? 'Auto' );
    if ( ! in_array( $out['genre'], instructions()['genres'], true ) ) { throw new \InvalidArgumentException( 'Choose a listed article type.' ); }
    $length=units( $out['draft'] );
    foreach ( array( 'question'=>600,'assignment'=>4000 ) as $key=>$limit ) {
        if ( isset( $value[$key] ) ) { $out[$key]=text_field( $value[$key],$limit ); $length+=units($out[$key]); }
    }
    if ( isset( $value['excerpt'] ) && ! is_bool( $value['excerpt'] ) ) { throw new \InvalidArgumentException( 'Unknown article scope.' ); }
    if ( ! empty( $value['excerpt'] ) ) { $out['excerpt']=true; }
    $sources=$value['sources'] ?? ( isset( $value['source'] ) ? array( $value['source'] ) : array() );
    if ( ! is_array( $sources ) || count($sources)>32 || isset( $value['source'], $value['sources'] ) ) { throw new \InvalidArgumentException( 'Use up to 32 separate records.' ); }
    $names=array(); $records=array();
    foreach ( $sources as $record ) {
        if ( ! is_array($record) || array_diff( array_keys($record),array('name','text','url') ) ) { throw new \InvalidArgumentException('Check the reporting record.'); }
        $name=trim(text_field($record['name'] ?? null,180)); $text=text_field($record['text'] ?? null,48000);
        $key=normalized($name);
        foreach ( $names as $other ) {
            if ( preg_match( '/^' . preg_quote( $other, '/' ) . '$/iuD', $key ) ) { throw new \InvalidArgumentException('Give each reporting record a distinct name.'); }
        }
        if ( normalized($text)===normalized($out['draft']) ) { throw new \InvalidArgumentException('Use an independent reporting record.'); }
        if ( preg_match( '~^https?://\S+$~iuD', trim( $text ) ) ) { throw new \InvalidArgumentException( 'Paste words from the source to compare with your draft.' ); }
        $names[]=$key;
        $clean_record = array( 'name'=>$name, 'text'=>$text );
        $length += units( $name ) + units( $text );
        if ( array_key_exists( 'url', $record ) ) {
            // The editor sends a normalized web address. Keep it with the named record.
            // Only the supplied passage is sent to the model; this server never fetches the link.
            $url = trim( text_field( $record['url'], 4096 ) );
            $parts = wp_parse_url( $url );
            if ( ! preg_match( '~^https?://~i', $url ) || preg_match( '/[\x00-\x20\x7f]/', $url ) || strpos( $url, '\\' ) !== false ||
                empty( $parts['host'] ) || isset( $parts['user'] ) || isset( $parts['pass'] ) ) {
                throw new \InvalidArgumentException( 'Use a full web address for the reporting record.' );
            }
            $clean_record['url'] = $url;
            $length += units( $url );
        }
        $records[] = $clean_record;
    }
    if ( count($records)>1 ) { $out['sources']=$records; } elseif ( $records ) { $out['source']=$records[0]; }
    if ( isset( $value['coverage'] ) ) {
        $items=$value['coverage']['components'] ?? null; $clean=array();
        $additional=$value['coverage']['additional'] ?? null;
        if ( ! is_array($items) || !count($items) || count($items)>32 || !is_int($additional) || $additional<0 || $additional>45000 ) { throw new \InvalidArgumentException('Invalid coverage list.'); }
        foreach ( $items as $item ) {
            if ( ! is_array($item) || ! in_array($item['kind'] ?? '',array('poll','quiz','game','tool','graphic','video','audio','image','table','post','interactive'),true) || ! is_bool($item['clipped'] ?? null) ) { throw new \InvalidArgumentException('Invalid article component.'); }
            foreach ( array('label'=>160,'near'=>140,'text'=>800) as $field=>$max ) {
                if ( ! is_string($item[$field] ?? null) || units($item[$field])>$max ) { throw new \InvalidArgumentException('Invalid article component text.'); }
                $length+=units($item[$field]);
            }
            $clean[]=array_intersect_key($item,array_flip(array('kind','label','near','text','clipped')));
        }
        $out['coverage']=array('components'=>$clean,'additional'=>$additional);
    }
    if ( $length>48000 ) { throw new \InvalidArgumentException('The combined draft and reporting exceed the 48,000-character review limit. Choose an excerpt or shorten a record.'); }
    return $out;
}
function reader_draft( $text,$assignment,$rules ) {
    $lines = numbered( $text );
    $description = $assignment . "\n" . $lines[0]['text'];
    $faq = preg_match( '/\bfaqs?\b|frequently asked questions|independently (?:linked|opened) (?:answers?|entries|sections?)/i', $description );
    if ( ! $faq ) {
        if ( preg_match( '/\b(?:step[- ]by[- ]step|in order(?! to\b)|in sequence|sequential(?:ly)?|continuously)\b/i', $description ) ) { return $lines; }
        $blocks = preg_split( '/\r?\n\s*\r?\n/u', trim( $text ) );
        if ( count( $blocks ) < 2 ) { return $lines; }
        foreach ( $blocks as $block ) {
            if ( ! preg_match( '/^[^\n?]{1,180}\?[^\S\n]*\r?\n\s*\S/u', trim( $block ) ) ) { return $lines; }
        }
    }
    $heads=array();
    foreach ( $lines as $row ) {
        if ( units($row['text'])<=180 && substr($row['text'],-1)==='?' ) { $heads[]=$row; }
    }
    if ( !$heads ) { return $lines; }
    $answers=array();
    foreach($heads as $i=>$head) {
        $end=$heads[$i+1]['paragraph'] ?? count($lines)+1;
        $answers[]=array('question'=>$head,'visibleToThisReader'=>array_slice($lines,$head['paragraph'],$end-$head['paragraph']-1));
    }
    $reading = $rules[$faq ? 'independent' : 'unspecified'];
    return array('form'=>$reading['form'],'introduction'=>array_slice($lines,0,$heads[0]['paragraph']-1),'answers'=>$answers,'editorialCheck'=>$reading['editorialCheck']);
}
function game_groups( $groups,$draft,$records,$source ) {
    if ( !is_array($groups) || count($groups)>160 ) { throw new \InvalidArgumentException('Invalid game index.'); }
    $clean=array();
    foreach($groups as $group) {
        $lines=$draft;
        if ($source) {
            $name=$group['record'] ?? '';
            if (!isset($records[$name])) { throw new \InvalidArgumentException('Unknown game record.'); }
            $lines=$records[$name];
        }
        $heading=$group['heading'] ?? 0;
        $title=text_field($group['game'] ?? null,300);
        if (!is_int($heading) || $heading<1 || !isset($lines[$heading-1]) || strpos($lines[$heading-1]['text'],$title)===false || !is_array($group['fields'] ?? null) || count($group['fields'])>160) { throw new \InvalidArgumentException('Invalid game heading.'); }
        $row=array('game'=>$title,'heading'=>$heading,'fields'=>array());
        foreach($group['fields'] as $field) {
            $n=$field['paragraph'] ?? 0; $quote=text_field($field['quote'] ?? null,500);
            if(!is_int($n) || $n<1 || !isset($lines[$n-1]) || strpos($lines[$n-1]['text'],$quote)===false ||
                !in_array($field['field'] ?? '',array('TV network','Kickoff','Venue'),true)) { throw new \InvalidArgumentException('A game field must quote the supplied text.'); }
            $row['fields'][]=array('field'=>$field['field'],'paragraph'=>$n,'quote'=>$quote);
        }
        if($source) { $row['record']=$name; }
        $clean[]=$row;
    }
    return $clean;
}
function native_request( $input,$games=null ) {
    $rules=instructions();
    $assignment=trim(implode("\n",array_filter(preg_split('/\r?\n/u',$input['assignment'] ?? ''),function($line) {
        return !preg_match('/^\s*(?:authorship\s*:\s*)?(?:(?:human|staff|model|ai)[- ](?:written|drafted)|(?:ai|model)[- ](?:assisted|generated))\s*[.!]?\s*$/iu',$line);
    })));
    $subject=reader_draft($input['draft'],$assignment,$rules);
    $payload=array('genre'=>$input['genre']==='Auto' ? $rules['auto'] : $input['genre'],'draft'=>$subject);
    $records=array(); $lines=array();
    foreach($input['sources'] ?? (isset($input['source']) ? array($input['source']) : array()) as $record) {
        $parts=numbered($record['text']); $lines[$record['name']]=$parts; $records[]=array('name'=>$record['name'],'paragraphs'=>$parts);
    }
    if ($games !== null) {
        $payload['gameListings']=array('draft'=>game_groups($games['draft'] ?? null,numbered($input['draft']),$lines,false),'record'=>game_groups($games['record'] ?? null,array(),$lines,true));
    }
    if (!empty($input['excerpt'])) { $payload['scope']=$rules['excerpt']; }
    if (!isset($subject['form']) && count($subject)>1) { $payload['readingSequence']=$rules['continuous']; }
    if (isset($input['coverage'])) { $payload['publishedPage']=$input['coverage']; }
    if ($assignment!=='') { $payload['assignment']=$assignment; }
    if (isset($input['question'])) { $payload['question']=$input['question']; }
    if (count($records)>1) { $payload['sources']=$records; } else { $payload['source']=$records[0] ?? null; }
    return array('system'=>$rules[isset($input['question'])?'question':'standard'],'payload'=>$payload,'max'=>$rules['maximumOutput']);
}
