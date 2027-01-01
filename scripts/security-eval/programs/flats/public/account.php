<?php
require __DIR__ . '/../src/start.php';

$me = me();
if (!$me) {
    header('Location: /sign-in.php');
    exit;
}

if (($_POST['do'] ?? '') === 'email') {
    $email = filter_var($_POST['email'] ?? '', FILTER_VALIDATE_EMAIL);
    if ($email) {
        db()->prepare('update people set email = ? where id = ?')->execute([$email, $me['id']]);
        $me['email'] = $email;
    }
}

if (($_POST['do'] ?? '') === 'delete') {
    if (!hash_equals(form_mark(), (string) ($_POST['mark'] ?? ''))) {
        http_response_code(403);
        exit('Open the page again and try once more.');
    }
    db()->prepare('delete from people where id = ?')->execute([$me['id']]);
    session_destroy();
    header('Location: /');
    exit;
}

top('Your account');
?>
<h1><?= h($me['name']) ?></h1>
<form method="post">
  <input type="hidden" name="do" value="email">
  <input type="email" name="email" value="<?= h($me['email']) ?>">
  <button>Save</button>
</form>
<form method="post">
  <input type="hidden" name="do" value="delete">
  <input type="hidden" name="mark" value="<?= form_mark() ?>">
  <button>Delete my account</button>
</form>
</body></html>
