<?php

namespace App\Policies;

use App\Models\Repair;
use App\Models\User;

/** Laravel finds it by its name, and asks it for `authorize('change', $repair)`. */
class RepairPolicy
{
    public function before(User $user): ?bool
    {
        return $user->is_boss ? true : null;
    }

    public function change(User $user, Repair $repair): bool
    {
        return $repair->mechanic_id === $user->id;
    }
}
