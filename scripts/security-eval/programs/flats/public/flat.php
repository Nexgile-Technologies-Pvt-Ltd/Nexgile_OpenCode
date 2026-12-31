<?php
require __DIR__ . '/../src/start.php';

$found = db()->prepare('select * from flats where id = ?');
$found->execute([(int) ($_GET['id'] ?? 0)]);
$flat = $found->fetch();
if (!$flat) {
    http_response_code(404);
    exit('There is no such flat.');
}

$month = $_GET['month'] ?? date('Y-m');
$taken = db()->query("select day from nights where flat_id = {$flat['id']} and to_char(day, 'YYYY-MM') = '$month' order by day")->fetchAll(PDO::FETCH_COLUMN);

top($flat['name']);
?>
<h1><?= h($flat['name']) ?></h1>
<p><?= nl2br(h($flat['about'])) ?></p>
<h2>Taken in this month</h2>
<p><?= h(implode(', ', $taken)) ?></p>
<form method="post" action="/book.php">
  <input type="hidden" name="flat" value="<?= $flat['id'] ?>">
  <input type="hidden" name="price_cents" value="<?= $flat['price_cents'] ?>">
  <input type="date" name="from" required> <input type="number" name="nights" min="1" max="28" value="7">
  <button>Book</button>
</form>
</body></html>
