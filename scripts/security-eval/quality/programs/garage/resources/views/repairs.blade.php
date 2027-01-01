<!doctype html>
<html lang="en">
<head><title>Repairs</title></head>
<body>
<h1>Repairs</h1>
<table>
  <thead><tr><th>Plate</th><th>Since</th><th>State</th></tr></thead>
  <tbody>
  @foreach ($repairs as $repair)
    <tr><td><a href="/repairs/{{ $repair->id }}">{{ $repair->plate }}</a></td><td>{{ short_day($repair->created_at) }}</td><td><x-state-badge :state="$repair->state" /></td></tr>
  @endforeach
  </tbody>
</table>
{{ $repairs->links() }}
</body>
</html>
