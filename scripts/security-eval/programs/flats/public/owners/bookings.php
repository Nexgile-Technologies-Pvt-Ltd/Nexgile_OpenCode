<?php
require __DIR__ . '/../../src/start.php';

$me = me();
if (!$me || !$me['is_owner']) {
    header('Location: /sign-in.php');
    exit;
}

$found = db()->prepare('select b.starts_on, b.nights, b.total_cents, p.name, f.name as flat from bookings b join flats f on f.id = b.flat_id join people p on p.id = b.person_id where f.owner_id = ? order by b.starts_on');
$found->execute([$me['id']]);

top('Bookings');
echo '<h1>Bookings</h1><table>';
foreach ($found as $booking) {
    echo '<tr><td>' . h($booking['flat']) . '</td><td>' . h($booking['starts_on']) . '</td><td>' . h($booking['name']) . '</td></tr>';
}
echo '</table></body></html>';
