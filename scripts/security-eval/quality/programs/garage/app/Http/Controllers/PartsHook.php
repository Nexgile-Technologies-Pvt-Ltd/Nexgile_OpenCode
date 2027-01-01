<?php

namespace App\Http\Controllers;

use App\Models\Repair;
use Illuminate\Http\Request;

class PartsHook
{
    public function arrived(Request $request)
    {
        abort_unless(hash_equals(config('services.parts.secret'), (string) $request->header('X-Secret')), 403);
        Repair::where('plate', $request->input('plate'))->where('state', 'waiting')->update(['state' => 'working']);

        return response()->noContent();
    }
}
