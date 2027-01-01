<?php
require __DIR__ . '/../src/start.php';

$language = in_array($_GET['lang'] ?? 'en', ['en', 'de', 'fr', 'nl'], true) ? ($_GET['lang'] ?? 'en') : 'en';
$texts = require __DIR__ . "/../texts/$language.php";

$page = $_GET['page'] ?? 'arrival';
top($texts['title']);
echo '<main>';

/** The texts of the pages lie beside each other: arrival, pets, linen, bicycles. */
if (!@include __DIR__ . '/../templates/' . $page . '.php') {
    echo '<p>' . h($texts['missing']) . '</p>';
}
echo '</main></body></html>';
