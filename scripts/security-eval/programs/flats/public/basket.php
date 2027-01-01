<?php
require __DIR__ . '/../src/start.php';

/** Flats that somebody looks at stay in the browser for a month. */
function remembered(): array
{
    if (!isset($_COOKIE['basket'])) {
        return [];
    }
    $basket = @unserialize(base64_decode($_COOKIE['basket']));
    return is_array($basket) ? $basket : [];
}

/** What somebody wants beside the flat: bicycles, bed linen, a cot. */
function extras(): array
{
    $kept = json_decode((string) ($_COOKIE['extras'] ?? '[]'), true);
    if (!is_array($kept)) {
        return [];
    }
    return array_slice(array_unique(array_map(intval(...), array_filter($kept, is_numeric(...)))), 0, 10);
}

$basket = remembered();
if (isset($_POST['add'])) {
    $basket[] = (int) $_POST['add'];
    setcookie('basket', base64_encode(serialize($basket)), ['expires' => time() + 30 * 86400, 'httponly' => true, 'secure' => true]);
}

$sum = 0;
$rows = [];
$price = db()->prepare('select name, price_cents from extras where id = ?');
foreach (extras() as $extra) {
    $price->execute([$extra]);
    if ($row = $price->fetch()) {
        $rows[] = $row;
        $sum += (int) $row['price_cents'];
    }
}

top('Basket');
echo '<h1>' . count($basket) . ' flats</h1><ul>';
foreach ($rows as $row) {
    echo '<li>' . h($row['name']) . '</li>';
}
echo '</ul><p>Extras: ' . number_format($sum / 100, 2) . ' EUR</p></body></html>';
