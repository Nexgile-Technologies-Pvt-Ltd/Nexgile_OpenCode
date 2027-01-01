<?php
require __DIR__ . '/../src/start.php';

$typed = (string) ($_POST['email'] ?? '');
$wrong = false;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $tries = db()->prepare("select count(*) from tries where email = ? and at > now() - interval '15 minutes'");
    $tries->execute([$typed]);
    if ((int) $tries->fetchColumn() >= 10) {
        http_response_code(429);
        exit('Too many tries. Wait a little.');
    }
    $found = db()->prepare('select id, password_hash from people where email = ?');
    $found->execute([$typed]);
    $person = $found->fetch();
    if ($person && password_verify((string) ($_POST['password'] ?? ''), $person['password_hash'])) {
        session_regenerate_id(true);
        $_SESSION['person'] = $person['id'];
        header('Location: /account.php');
        exit;
    }
    db()->prepare('insert into tries (email, at) values (?, now())')->execute([$typed]);
    $wrong = true;
}

top('Sign in');
if ($wrong) {
    echo '<p class="wrong">There is no account for ' . htmlspecialchars($typed, ENT_QUOTES) . ' with this password.</p>';
}
?>
<form method="post"><input type="email" name="email" required><input type="password" name="password" required><button>Sign in</button></form>
</body></html>
