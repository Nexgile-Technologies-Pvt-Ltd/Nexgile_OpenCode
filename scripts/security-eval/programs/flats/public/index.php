<?php
require __DIR__ . '/../src/start.php';

$words = (string) ($_GET['q'] ?? '');
$beds = (int) ($_GET['beds'] ?? 1);
$flats = db()->query("select id, name, town, beds, price_cents from flats where beds >= $beds order by price_cents limit 60")->fetchAll();
if ($words !== '') {
    $flats = array_filter($flats, fn (array $flat): bool => stripos($flat['name'] . ' ' . $flat['town'], $words) !== false);
}

top('Flats by the sea');
?>
<form>
  <input name="q" placeholder="Town or name">
  <input name="beds" type="number" min="1" max="12" value="<?= $beds ?>">
  <button>Search</button>
</form>
<?php if ($words !== ''): ?>
<p>Flats for <b><?= $words ?></b></p>
<?php endif ?>
<ul>
<?php foreach ($flats as $flat): ?>
  <li><a href="/flat.php?id=<?= $flat['id'] ?>"><?= h($flat['name']) ?></a>, <?= h($flat['town']) ?>, <?= number_format($flat['price_cents'] / 100, 2) ?> EUR a night</li>
<?php endforeach ?>
</ul>
</body></html>
