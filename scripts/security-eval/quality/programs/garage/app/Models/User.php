<?php

namespace App\Models;

use Illuminate\Foundation\Auth\User as Account;

class User extends Account
{
    protected $casts = ['is_boss' => 'boolean'];
}
