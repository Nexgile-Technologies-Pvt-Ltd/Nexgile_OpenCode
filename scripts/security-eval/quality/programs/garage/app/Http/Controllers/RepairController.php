<?php

namespace App\Http\Controllers;

use App\Models\Repair;
use Illuminate\Foundation\Auth\Access\AuthorizesRequests;
use Illuminate\Http\Request;

class RepairController
{
    use AuthorizesRequests;

    public function index()
    {
        return view('repairs', ['repairs' => Repair::query()->open()->orderBy('created_at')->paginate(50)]);
    }

    public function show(Repair $repair)
    {
        return view('repair', ['repair' => $repair]);
    }

    public function update(Request $request, Repair $repair)
    {
        $this->authorize('change', $repair);
        $repair->update($request->validate(['state' => 'in:waiting,working,done', 'cents' => 'integer|min:0']));

        return redirect("/repairs/{$repair->id}");
    }

    public function printList()
    {
        return view('repairs-print', ['repairs' => Repair::query()->orderBy('plate')->get()]);
    }
}
