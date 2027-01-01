<?php
require __DIR__ . '/../../src/start.php';

$me = me();
if (!$me || !$me['is_owner']) {
    header('Location: /sign-in.php');
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals(form_mark(), (string) ($_POST['mark'] ?? ''))) {
        http_response_code(403);
        exit('Open the page again and try once more.');
    }
    $cents = max(1_000, min(200_000, (int) ($_POST['price_cents'] ?? 0)));
    db()->prepare('update flats set price_cents = ? where id = ?')->execute([$cents, (int) ($_POST['flat'] ?? 0)]);
}

top('Prices');
echo '<h1>Prices</h1><table>';
foreach (db()->query('select id, name, price_cents from flats order by name') as $flat) {
    echo '<tr><td>' . h($flat['name']) . '</td><td>' . number_format($flat['price_cents'] / 100, 2) . '</td></tr>';
}
echo '</table><form method="post"><input type="hidden" name="mark" value="' . form_mark() . '"><input name="flat"><input name="price_cents"><button>Save</button></form></body></html>';
