<!doctype html>
<html lang="en">
<head><title>{{ $repair->plate }}</title></head>
<body>
<h1>{{ $repair->plate }}</h1>
<p><x-state-badge :state="$repair->state" /> {{ $repair->sum }}</p>
</body>
</html>
