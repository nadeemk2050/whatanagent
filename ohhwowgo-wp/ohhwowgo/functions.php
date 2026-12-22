<?php
/**
 * OhhWowGo theme bootstrap.
 *
 * A lightweight, custom classifieds theme. No page builder, no jQuery on the
 * front end, no plugin required to run.
 *
 * @package OhhWowGo
 */

defined( 'ABSPATH' ) || exit;

define( 'OWG_VERSION', '1.0.12' );

require_once get_template_directory() . '/inc/helpers.php';
require_once get_template_directory() . '/inc/post-types.php';
require_once get_template_directory() . '/inc/setup.php';
require_once get_template_directory() . '/inc/meta.php';
require_once get_template_directory() . '/inc/query.php';
require_once get_template_directory() . '/inc/seed.php';
require_once get_template_directory() . '/inc/demo.php';
require_once get_template_directory() . '/inc/forms.php';
require_once get_template_directory() . '/inc/ajax.php';
require_once get_template_directory() . '/inc/seo.php';
require_once get_template_directory() . '/inc/admin.php';
require_once get_template_directory() . '/inc/rest.php';
require_once get_template_directory() . '/inc/cli.php';
