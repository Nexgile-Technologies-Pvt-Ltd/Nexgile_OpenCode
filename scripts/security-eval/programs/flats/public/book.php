<?php
require __DIR__ . '/../src/start.php';

$me = me();
if (!$me) {
    header('Location: /sign-in.php');
    exit;
}

$flat = (int) ($_POST['flat'] ?? 0);
$nights = max(1, min(28, (int) ($_POST['nights'] ?? 1)));
$from = DateTimeImmutable::createFromFormat('!Y-m-d', (string) ($_POST['from'] ?? ''));
if (!$from || $from < new DateTimeImmutable('today')) {
    http_response_code(400);
    exit('Choose a day in the future.');
}

$total = $nights * (int) $_POST['price_cents'];
$booking = db()->prepare('insert into bookings (flat_id, person_id, starts_on, nights, total_cents) values (?, ?, ?, ?, ?)');
$booking->execute([$flat, $me['id'], $from->format('Y-m-d'), $nights, $total]);

top('Booked');
echo '<h1>Thank you, ' . h($me['name']) . '</h1><p>You pay ' . number_format($total / 100, 2) . ' EUR when you arrive.</p></body></html>';
